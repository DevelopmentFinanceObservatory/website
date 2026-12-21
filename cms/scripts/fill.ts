/**
 * Sets the fields a dataset's documents lack from a copy file, for a field
 * that became required after its document was written (docs/design/cms.md,
 * "Rollout and rollback", step 2). From cms/, with SANITY_STUDIO_PROJECT_ID
 * and SANITY_STUDIO_DATASET set for the dataset:
 *
 *   pnpm exec sanity exec scripts/fill.ts --with-user-token -- <copy file> [<id>.<path> ...] [--write]
 *
 * lists each field a document or its draft lacks as `<id>.<path>`, and with
 * `--write` sets the fields named, and the fields inside them, on the
 * published document and its draft. An empty optional field has a meaning of
 * its own, such as the hero's phone lines, so it is set only when named.
 */

import { readFileSync } from 'node:fs';

import { getCliClient } from 'sanity/cli';

import { missing, named } from './missing.ts';

type Document = Record<string, unknown> & { _id: string };

const args = process.argv.slice(2);
const [file, ...names] = args.filter((arg) => !arg.startsWith('-'));
const write = args.includes('--write');

if (!file) {
    throw new Error('Name the copy file, such as ../src/lib/cms/test/fixtures/copy.ndjson.');
}

if (write && names.length === 0) {
    throw new Error(
        'Name the fields to set as <id>.<path>, as the run without --write lists them.',
    );
}

const client = getCliClient({ apiVersion: '2025-02-19', perspective: 'raw' });
const copies = readFileSync(file, 'utf8')
    .split('\n')
    .filter((line) => line.trim())
    .map((line) => JSON.parse(line) as Document);
const held = await client.fetch<Document[]>('*[_id in $ids]', {
    ids: copies.flatMap(({ _id }) => [_id, `drafts.${_id}`]),
});
let count = 0;

for (const copy of copies) {
    for (const document of held.filter(
        ({ _id }) => _id === copy._id || _id === `drafts.${copy._id}`,
    )) {
        const lacking = missing(copy, document);
        const fields = write ? named(lacking, copy._id, names) : lacking;
        const draft = document._id === copy._id ? '' : ' (draft)';

        for (const path of Object.keys(fields)) {
            console.log(`${copy._id}.${path}${draft}`);
        }

        count += Object.keys(fields).length;

        if (write && Object.keys(fields).length > 0) {
            await client.patch(document._id).setIfMissing(fields).commit();
        }
    }
}

console.log(
    `${count} field${count === 1 ? '' : 's'} ${write ? 'set' : 'missing'} in ${client.config().dataset}.`,
);
