import { setTimeout as sleep } from 'node:timers/promises';
import { drizzle } from 'drizzle-orm/node-postgres';

import { apisSiteFetch } from '../src/lib/apisAuth.ts';
import { searchApiBase } from '../src/lib/searchApi.ts';
import { openPool } from '../scripts/open-pool.ts';
import {
    beforeDeadline,
    checkLibraryShares,
    guardCheck,
    readLiveArtifacts,
    RUN_DEADLINE_MS,
} from './library-share-check.ts';

// Counts from the command's start, so a database that never answers ends with `run_deadline`.
const deadline = AbortSignal.timeout(RUN_DEADLINE_MS);

const CLOSE_MS = 5_000;

// Exits 0 when every artifact's share reads, and 1 otherwise.
const main = async (): Promise<0 | 1> => {
    const base = searchApiBase();
    // The check is for no visitor, so it names no caller.
    const backend = { base, fetch: apisSiteFetch, nameCaller: () => {} };
    const { pool, close } = await beforeDeadline(openPool(), deadline);

    try {
        return await checkLibraryShares({
            artifacts: await beforeDeadline(readLiveArtifacts(drizzle(pool)), deadline),
            backend,
            log: (line) => console.log(line),
            deadline,
        });
    } finally {
        await Promise.race([close().catch(() => {}), sleep(CLOSE_MS)]);
    }
};

// RUN_DEADLINE_MS leaves three minutes, of which the pool's close takes at most CLOSE_MS.
const DRAIN_MS = 60_000;

// A write's callback runs after the writes queued before it.
const drained = (stream: NodeJS.WriteStream): Promise<void> =>
    new Promise((resolve) => {
        stream.write('', () => resolve());
    });

// Exits explicitly, so an open connection cannot hold the task to its timeout. Pipe writes can be
// asynchronous, hence the drain.
void guardCheck(main, (line) => console.error(line)).then(async (code) => {
    await Promise.race([
        Promise.all([drained(process.stdout), drained(process.stderr)]),
        sleep(DRAIN_MS),
    ]);
    process.exit(code);
});
