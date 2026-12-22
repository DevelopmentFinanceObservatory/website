/**
 * Writes the snapshot of the site's copy that `next build` prerenders from
 * and a server starts from (`snapshotOf` in src/lib/cms/snapshot.ts), and
 * fails when it cannot. `pnpm build` runs it first:
 *
 *   node scripts/cms-snapshot.ts
 *
 * `pnpm build` gives it the env files `next build` reads, in Next's order of
 * precedence.
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { cmsSetting, SNAPSHOT_FILE } from '../src/lib/cms/setting.ts';
import { snapshotOf } from '../src/lib/cms/snapshot.ts';

const setting = cmsSetting();
const source =
    setting && 'sanity' in setting ? `the ${setting.sanity.dataset} dataset` : setting?.file;

try {
    const snapshot = await snapshotOf(setting);

    mkdirSync(path.dirname(SNAPSHOT_FILE), { recursive: true });
    writeFileSync(SNAPSHOT_FILE, snapshot);
    console.log(`cms: wrote ${SNAPSHOT_FILE} from ${source}`);
} catch (error) {
    console.error(`cms: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
}
