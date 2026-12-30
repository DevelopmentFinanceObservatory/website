/**
 * Runs the docs URL tests against the production build (`pnpm build` first)
 * serving the fixture corpus, on a throwaway database:
 *
 *   node e2e/docs/local.ts
 */
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import path from 'node:path';

import { makeReader } from '../studio-replay/account.ts';
import { startSite } from '../studio-replay/site.ts';

const reader = await makeReader();

try {
    const site = await startSite(reader);

    try {
        const tests = spawn(
            process.execPath,
            ['--test', path.join(import.meta.dirname, '*.test.ts')],
            { env: { ...process.env, DOCS_E2E_BASE_URL: site.url }, stdio: 'inherit' },
        );
        const [code] = await once(tests, 'exit');

        process.exitCode = typeof code === 'number' ? code : 1;
    } finally {
        await site.stop();
    }
} finally {
    await reader.close();
}
