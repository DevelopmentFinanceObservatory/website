import { setTimeout as sleep } from 'node:timers/promises';
import { parseArgs } from 'node:util';

import { openPool } from '../scripts/open-pool.ts';
import { outcomeLine, targetOf } from './identity-references.ts';
import { eraseOldShares, writeOldShares } from './old-shares.ts';

// Erases the old `share` table's rows in two runs, with dfo-apis' check between
// them (docs/share-export.md, "Erase the old table"). Bundled by
// `pnpm build:erase-old-shares`. It reads the database as the runtime does.

// How long the run waits for the pool to close, and then for its log line
// to reach the reader, before it exits.
const CLOSE_MS = 5_000;
const DRAIN_MS = 60_000;

const USAGE = `usage: node db/erase-old-shares.ts (--out <path or gs:// URI> | --erase <checked>)

  --out    list the old shares in this new file, or new gs://bucket/object; erases nothing
  --erase  erase them for good; <checked> is the value of dfo-apis' old_shares_checked line`;

const readArgs = () => {
    try {
        const { values } = parseArgs({
            options: {
                out: { type: 'string' },
                erase: { type: 'string' },
                help: { type: 'boolean' },
            },
        });
        const { out, erase, help = false } = values;
        const target = erase === undefined ? targetOf(out ?? '') : null;
        const checked = out === undefined && /^[0-9a-f]{64}$/.test(erase ?? '') ? erase : null;

        return { help, target, checked };
    } catch {
        return { help: false, target: null, checked: null };
    }
};

const main = async (): Promise<0 | 1> => {
    const { help, target, checked } = readArgs();

    if (help || !(target || checked)) {
        (help ? console.log : console.error)(USAGE);

        return help ? 0 : 1;
    }

    const { pool, close } = await openPool();

    try {
        const line = target
            ? { event: 'old_shares_listed', shares: await writeOldShares(pool, { target }) }
            : { event: 'old_shares_erased', shares: await eraseOldShares(pool, checked!) };

        console.log(JSON.stringify({ ...line, severity: 'INFO' }));

        return 0;
    } finally {
        await Promise.race([close().catch(() => {}), sleep(CLOSE_MS)]);
    }
};

// Resolves once every line written to `stream` so far has reached the reader.
const drained = (stream: NodeJS.WriteStream): Promise<void> =>
    new Promise((resolve) => {
        stream.write('', () => resolve());
    });

// A connection left open cannot hold the execution to its task timeout, or
// make an erasure that committed read as failed. Until the run ends the exit
// code is 1.
process.exitCode = 1;
void main()
    .catch((error: unknown) => {
        console.error(JSON.stringify({ ...outcomeLine({ error }), event: 'old_shares_failed' }));

        return 1 as const;
    })
    .then(async (code) => {
        await Promise.race([
            Promise.all([drained(process.stdout), drained(process.stderr)]),
            sleep(DRAIN_MS),
        ]);
        process.exit(code);
    });
