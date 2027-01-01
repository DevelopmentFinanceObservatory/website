/**
 * Starts the production build's standalone server (`pnpm build` first). Its made-up environment
 * satisfies src/instrumentation.ts's production checks and reaches no outside service.
 */
import { spawn } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import { existsSync, symlinkSync } from 'node:fs';
import { createServer } from 'node:net';
import path from 'node:path';

import { METADATA_IDENTITY_URL } from '../../src/lib/googleIdToken.ts';
import { SERVICE_TOKEN } from '../../src/lib/test/siteProof.ts';

const ROOT = path.resolve(import.meta.dirname, '..', '..');
const BUILD = path.join(ROOT, '.next');
const STANDALONE = path.join(BUILD, 'standalone');
// Port 9 (discard) on localhost: nothing listens, so a call fails at once.
const NOWHERE = 'http://127.0.0.1:9';
const START_MS = 60_000;
const DOCS_CORPUS_DIR = path.join(ROOT, 'src', 'lib', 'docs', 'test', 'fixtures', 'corpus');

const freePort = () =>
    new Promise<number>((resolve, reject) => {
        const probe = createServer();

        probe.once('error', reject);
        probe.listen(0, '127.0.0.1', () => {
            const address = probe.address();
            const port = typeof address === 'object' && address ? address.port : 0;

            probe.close(() => resolve(port));
        });
    });

// The standalone server needs these beside it. deploy/Dockerfile copies them.
const linkAssets = () => {
    const links: [string, string][] = [
        [path.join(STANDALONE, '.next', 'static'), path.join(BUILD, 'static')],
        [path.join(STANDALONE, 'public'), path.join(ROOT, 'public')],
    ];

    for (const [link, target] of links) {
        if (!existsSync(link)) {
            symlinkSync(target, link);
        }
    }
};

export const CALLER_KEY = 'e2e-caller-key';

const signingKey = (): string =>
    JSON.stringify({
        ...generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ format: 'jwk' }),
        kid: 'e2e',
    });

/** A preload answers the metadata server, and sends each URL of `moved` to its address. */
export const serviceSettings = (moved: Record<string, string> = {}): Record<string, string> => {
    const preload = `const send = globalThis.fetch;
        const moved = ${JSON.stringify(moved)};
        globalThis.fetch = async (url, init) =>
            String(url).startsWith(${JSON.stringify(METADATA_IDENTITY_URL)})
                ? new Response(${JSON.stringify(SERVICE_TOKEN)})
                : send(moved[String(url)] ?? url, init);`;

    return {
        K_SERVICE: 'website',
        NODE_OPTIONS: `--import=data:text/javascript,${encodeURIComponent(preload)}`,
    };
};

/** `settings` adds to the environment or replaces parts of it. */
export const startSite = async (
    database: {
        databaseUrl: string;
        secret: string;
    },
    settings: Record<string, string> = {},
): Promise<{ url: string; stop: () => Promise<void> }> => {
    if (!existsSync(path.join(STANDALONE, 'server.js'))) {
        throw new Error('No production build: run `pnpm build` first.');
    }

    linkAssets();

    const port = await freePort();
    const url = `http://127.0.0.1:${port}`;
    const child = spawn(process.execPath, [path.join(STANDALONE, 'server.js')], {
        cwd: STANDALONE,
        env: {
            PATH: process.env.PATH,
            NODE_ENV: 'production',
            NEXT_TELEMETRY_DISABLED: '1',
            HOSTNAME: '127.0.0.1',
            PORT: String(port),
            SEARCH_API_BASE: NOWHERE,
            DOCS_CORPUS_DIR,
            DATABASE_URL: database.databaseUrl,
            BETTER_AUTH_SECRET: database.secret,
            BETTER_AUTH_URL: url,
            CALLER_HMAC_KEY: CALLER_KEY,
            DFO_TOKEN_ISSUER: url,
            DFO_TOKEN_SIGNING_KEY: signingKey(),
            API_KEYS_ENABLED: 'false',
            VISITOR_LIMITS_ENABLED: 'false',
            STUDIO_PROMPT_ENABLED: 'true',
            ...settings,
        },
        stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';

    child.stdout.on('data', (chunk) => (output += chunk));
    child.stderr.on('data', (chunk) => (output += chunk));

    const stop = () =>
        new Promise<void>((resolve) => {
            if (child.exitCode !== null) {
                resolve();

                return;
            }

            child.once('exit', () => resolve());
            child.kill('SIGTERM');
        });
    const deadline = Date.now() + START_MS;

    while (Date.now() < deadline) {
        if (child.exitCode !== null) {
            throw new Error(`The site exited before it served /studio:\n${output}`);
        }

        try {
            const res = await fetch(`${url}/studio`);

            if (res.ok) {
                return { url, stop };
            }
        } catch {
            // Not listening yet.
        }

        await new Promise((resolve) => setTimeout(resolve, 250));
    }

    await stop();
    throw new Error(`The site did not serve /studio within ${START_MS / 1000} s:\n${output}`);
};
