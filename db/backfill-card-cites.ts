import { setTimeout as sleep } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { drizzle } from 'drizzle-orm/node-postgres';

import { apisSiteFetch } from '../src/lib/apisAuth.ts';
import { searchApiBase } from '../src/lib/searchApi.ts';
import { openPool } from '../scripts/open-pool.ts';
import { backfillCardCites, readCiteRows } from './card-cite-backfill.ts';

// Names each stored Library citation by the card it cites.
//
// node db/backfill-card-cites.ts # dry run: log what a write would do
// node db/backfill-card-cites.ts --write # write the citations' card ids
//
// Connects through WEBSITE_DB_* over the Cloud SQL connector, or DATABASE_URL locally, and reads
// shares from dfo-apis at SEARCH_API_BASE. Exits 0 when no artifact was left unnamed for a fault, 1
// otherwise, and 2 on a usage error.

const CLOSE_MS = 5_000;
const DRAIN_MS = 60_000;

const USAGE = `usage: node db/backfill-card-cites.ts [--dry-run | --write]

  --dry-run  (default) log what a write would do, and write nothing
  --write    write each published artifact's citation card ids`;

const main = async (): Promise<0 | 1 | 2> => {
    let values: { write?: boolean; 'dry-run'?: boolean; help?: boolean };

    try {
        ({ values } = parseArgs({
            options: {
                write: { type: 'boolean' },
                'dry-run': { type: 'boolean' },
                help: { type: 'boolean' },
            },
        }));
    } catch {
        console.error(USAGE);

        return 2;
    }

    if (values.help || (values.write && values['dry-run'])) {
        (values.help ? console.log : console.error)(USAGE);

        return values.help ? 0 : 2;
    }

    // The run is for no visitor, so it names no caller.
    const backend = { base: searchApiBase(), fetch: apisSiteFetch, nameCaller: () => {} };
    const { pool, close } = await openPool();

    try {
        const db = drizzle(pool);

        return await backfillCardCites({
            db,
            rows: await readCiteRows(db),
            backend,
            write: values.write === true,
            log: (line) => console.log(line),
        });
    } finally {
        await Promise.race([close().catch(() => {}), sleep(CLOSE_MS)]);
    }
};

// A write's callback runs after the writes queued before it.
const drained = (stream: NodeJS.WriteStream): Promise<void> =>
    new Promise((resolve) => {
        stream.write('', () => resolve());
    });

// Exits explicitly, so an open connection cannot hold the execution to its task timeout. Pipe
// writes can be asynchronous, hence the drain.
void main()
    .catch((error: unknown) => {
        console.error('ERROR:', error instanceof Error ? error.stack : error);

        return 1 as const;
    })
    .then(async (code) => {
        await Promise.race([
            Promise.all([drained(process.stdout), drained(process.stderr)]),
            sleep(DRAIN_MS),
        ]);
        process.exit(code);
    });
