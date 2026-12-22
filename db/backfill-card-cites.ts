import { setTimeout as sleep } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { drizzle } from 'drizzle-orm/node-postgres';

import { apisFetch } from '../src/lib/apisAuth.ts';
import { searchApiBase } from '../src/lib/searchApi.ts';
import { openPool } from '../scripts/open-pool.ts';
import { backfillCardCites, readCiteRows } from './card-cite-backfill.ts';
import { runJob, settings } from './job-errors.ts';

// Names each stored Library citation by the card it cites
// (db/card-cite-backfill.ts). Bundled by `pnpm build:backfill-card-cites`.
//
//   node db/backfill-card-cites.ts             # dry run: log what a write would do
//   node db/backfill-card-cites.ts --write     # write the citations' card ids
//
// It reads the database as the runtime does, through WEBSITE_DB_* over the
// Cloud SQL connector, or DATABASE_URL locally, and each artifact's share
// from dfo-apis at SEARCH_API_BASE through `apisFetch`, which adds the
// runtime service account's ID token on Cloud Run. It exits 0 when no
// artifact was left unnamed for a fault, 1 otherwise, and 2 on a usage
// error. It reads no share, and exits 1, unless dfo-apis' Presentation API
// health route answers at SEARCH_API_BASE (`CONTROL_PATH`).

// How long the run waits for the pool to close before it exits.
const CLOSE_MS = 5_000;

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

    // The backfill is the site's own, made for no visitor, so it names no
    // caller.
    const backend = { base: settings(searchApiBase), fetch: apisFetch, nameCaller: () => {} };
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

void runJob(main, { exitWhenDone: true });
