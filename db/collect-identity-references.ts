import { setTimeout as sleep } from 'node:timers/promises';
import { parseArgs } from 'node:util';

import { openPool } from '../scripts/open-pool.ts';
import { outcomeLine, targetOf, writePart } from './identity-references.ts';
import { runJob } from './job-errors.ts';

// Writes the website's part of an identity snapshot: every dataset id the
// database stores (db/identity-references.ts). Bundled by
// `pnpm build:collect-identity-references`.
//
//   node db/collect-identity-references.ts --release <release> --out <path or gs:// URI>
//
// It reads the database as the runtime does, through WEBSITE_DB_* over the
// Cloud SQL connector, or DATABASE_URL locally, and calls no other service
// but Cloud Storage for a gs:// output. It exits 0 when the part is written
// and 1 when it is not, and then leaves nothing at the output.

// How long the run waits for the pool to close before it exits.
const CLOSE_MS = 5_000;

const USAGE = `usage: node db/collect-identity-references.ts --release <release> --out <path or gs:// URI>

  --release  the graph release of the cutover taxonomy packaged with dfo-apis
  --out      the new file, or the new gs://bucket/object, the part is written to`;

const readArgs = () => {
    try {
        const { values } = parseArgs({
            options: {
                release: { type: 'string' },
                out: { type: 'string' },
                help: { type: 'boolean' },
            },
        });
        const target = targetOf(values.out ?? '');

        return {
            help: values.help === true,
            run:
                values.release && /^\S+$/.test(values.release) && target
                    ? { release: values.release, target }
                    : null,
        };
    } catch {
        return { help: false, run: null };
    }
};

const main = async (): Promise<0 | 1> => {
    const { help, run } = readArgs();

    if (help || !run) {
        (help ? console.log : console.error)(USAGE);

        return help ? 0 : 1;
    }

    const { pool, close } = await openPool();

    try {
        const trailer = await writePart(pool, run);

        console.log(JSON.stringify(outcomeLine({ release: run.release, trailer })));

        return 0;
    } finally {
        await Promise.race([close().catch(() => {}), sleep(CLOSE_MS)]);
    }
};

// Until the run ends the exit code is 1, so a run that stops short with
// nothing left to wait for does not read as a written part.
process.exitCode = 1;
void runJob(main, {
    report: (error) => console.error(JSON.stringify(outcomeLine({ error }))),
    exitWhenDone: true,
});
