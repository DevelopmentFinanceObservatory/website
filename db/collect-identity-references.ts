import { setTimeout as sleep } from 'node:timers/promises';
import { parseArgs } from 'node:util';

import { openPool } from '../scripts/open-pool.ts';
import { resolveRuntimeConnection } from './connection.ts';
import {
    CollectionRefused,
    outcomeLine,
    targetOf,
    writePart,
    writeShareOwners,
} from './identity-references.ts';

// Writes the website's part of an identity snapshot: every dataset id the
// database stores (db/identity-references.ts). Bundled by
// `pnpm build:collect-identity-references`.
//
//   node db/collect-identity-references.ts --release <release> --out <path or gs:// URI>
//   node db/collect-identity-references.ts --share-owners --out <path or gs:// URI>
//
// The second form writes the account of each share made while signed in
// (writeShareOwners) in place of the part.
//
// It reads the database as the runtime does, through WEBSITE_DB_* over the
// Cloud SQL connector, or DATABASE_URL locally, and calls no other service
// but Cloud Storage for a gs:// output. It exits 0 when the part is written
// and 1 when it is not, and then leaves nothing at the output.

// How long the run waits for the pool to close, and then for its log line
// to reach the reader, before it exits.
const CLOSE_MS = 5_000;
const DRAIN_MS = 60_000;

const USAGE = `usage: node db/collect-identity-references.ts (--release <release> | --share-owners) --out <path or gs:// URI>

  --release       the graph release of the cutover taxonomy packaged with dfo-apis
  --share-owners  write the account of each share instead of the part
  --out           the new file, or the new gs://bucket/object, to write to`;

const readArgs = () => {
    try {
        const { values } = parseArgs({
            options: {
                release: { type: 'string' },
                'share-owners': { type: 'boolean' },
                out: { type: 'string' },
                help: { type: 'boolean' },
            },
        });
        const target = targetOf(values.out ?? '');
        const { release } = values;
        const owners = values['share-owners'] === true;
        // One of the two, and never both.
        const named = owners ? release === undefined : /^\S+$/.test(release ?? '');

        return {
            help: values.help === true,
            run: target && named ? { release, target } : null,
        };
    } catch {
        return { help: false, run: null };
    }
};

// The connection's settings, whose errors name environment variables alone.
const checkSettings = () => {
    try {
        resolveRuntimeConnection();
    } catch (error) {
        throw new CollectionRefused(error instanceof Error ? error.message : 'no settings');
    }
};

const main = async (): Promise<0 | 1> => {
    const { help, run } = readArgs();

    if (help || !run) {
        (help ? console.log : console.error)(USAGE);

        return help ? 0 : 1;
    }

    checkSettings();

    const { pool, close } = await openPool();

    try {
        const { release, target } = run;
        const outcome =
            release === undefined
                ? { shares: await writeShareOwners(pool, { target }) }
                : { release, trailer: await writePart(pool, { release, target }) };

        console.log(JSON.stringify(outcomeLine(outcome)));

        return 0;
    } finally {
        await Promise.race([close().catch(() => {}), sleep(CLOSE_MS)]);
    }
};

// Resolves once every line written to `stream` so far has been handed to
// the reader: a write's callback runs after the writes queued before it.
const drained = (stream: NodeJS.WriteStream): Promise<void> =>
    new Promise((resolve) => {
        stream.write('', () => resolve());
    });

// The command exits once the run ends and its line is out, so a connection
// or connector left open cannot hold the execution to its task timeout.
// Until then the exit code is 1, so a run that stops short with nothing left
// to wait for does not read as a written part.
process.exitCode = 1;
void main()
    .catch((error: unknown) => {
        console.error(JSON.stringify(outcomeLine({ error })));

        return 1 as const;
    })
    .then(async (code) => {
        await Promise.race([
            Promise.all([drained(process.stdout), drained(process.stderr)]),
            sleep(DRAIN_MS),
        ]);
        process.exit(code);
    });
