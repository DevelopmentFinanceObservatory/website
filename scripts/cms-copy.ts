/**
 * Writes the copy file, src/lib/cms/test/fixtures/copy.ndjson, from the
 * published documents of a Sanity dataset, one JSON document per line:
 *
 *   node scripts/cms-copy.ts <project id> <dataset>
 *
 * Every document must pass its reader (`readDocument` in
 * src/lib/cms/content.ts), so the file holds a copy the site shows. It holds
 * no image, since an image's asset lives in its own dataset and a site
 * without a project serves none, so it leaves out each image field, and the
 * reader then checks the document without them. The publications follow,
 * by id, each that passes its reader (`readItem`) without its cover, and a
 * collection with fewer than a build needs (`COLLECTION_MINIMUM`) leaves the
 * file as it was. The file is also the seed of an empty dataset, and
 * `--missing` leaves a document that already exists untouched:
 *
 *   (cd cms && pnpm exec sanity dataset import ../src/lib/cms/test/fixtures/copy.ndjson --dataset <dataset> --missing)
 */

import { writeFileSync } from 'node:fs';

import {
    COLLECTION_MINIMUM,
    COLLECTION_TYPES,
    DOCUMENT_IDS,
    documentOf,
    itemsOf,
    queryUrl,
    readDocument,
    readItem,
    SITE_COPY_QUERY,
} from '../src/lib/cms/content.ts';

const COPY_FILE = new URL('../src/lib/cms/test/fixtures/copy.ndjson', import.meta.url);

const [projectId, dataset] = process.argv.slice(2);

if (!projectId || !dataset) {
    console.error('Usage: node scripts/cms-copy.ts <project id> <dataset>');
    process.exit(1);
}

const res = await fetch(queryUrl({ projectId, dataset }, SITE_COPY_QUERY));

if (res.status !== 200) {
    console.error(`Sanity answered HTTP ${res.status}`);
    process.exit(1);
}

const { result } = (await res.json()) as { result: unknown };
const documents = Array.isArray(result) ? result : [];
const lines: string[] = [];

// The dataset's own bookkeeping (_rev, _createdAt, _updatedAt) is left out,
// since an import writes its own, and so is each image field.
const keptOf = (document: Record<string, unknown>) =>
    Object.fromEntries(
        Object.entries(document).filter(
            ([name, value]) =>
                (!name.startsWith('_') || name === '_id' || name === '_type') &&
                (value as { _type?: unknown } | null)?._type !== 'image',
        ),
    );

for (const id of DOCUMENT_IDS) {
    const document = documentOf(documents, id) as Record<string, unknown> | undefined;
    const kept = keptOf(document ?? {});
    const read = readDocument(id, document && kept);

    if (!read.ok) {
        console.error(`${id} is refused at ${read.refusal.field} (${read.refusal.reason})`);
        process.exit(1);
    }

    lines.push(JSON.stringify(kept));
}

const documentCount = lines.length;

for (const type of COLLECTION_TYPES) {
    const items = itemsOf(documents, type).sort((a, b) => a._id.localeCompare(b._id));
    const before = lines.length;

    for (const item of items) {
        const kept = keptOf(item);
        const read = readItem(type, kept);

        if (read.ok) {
            lines.push(JSON.stringify(kept));
        } else {
            console.log(
                `${type} ${item._id} is left out at ${read.refusal.field} (${read.refusal.reason})`,
            );
        }
    }

    if (lines.length - before < COLLECTION_MINIMUM[type]) {
        console.error(
            `${type}: ${lines.length - before} pass, and a build needs ${COLLECTION_MINIMUM[type]}`,
        );
        process.exit(1);
    }
}

writeFileSync(COPY_FILE, `${lines.join('\n')}\n`);
console.log(
    `Wrote ${documentCount} documents and ${lines.length - documentCount} items to ${COPY_FILE.pathname}`,
);
