/**
 * `useDatasetDownload`, the search page's download, driven through
 * hookRuntime.ts against a scripted `fetch` that answers as the site's own
 * gateway does: the file of either path opens through a `download` link, and
 * the page itself never requests it.
 */
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { after, before, test } from 'node:test';

import { build } from 'esbuild';

import type { useDatasetDownload as UseDatasetDownload } from '../../../components/organisms/DataSearch/useDatasetDownload.ts';
import type { renderHook as RenderHook } from '../../studio/test/hookRuntime.ts';
import { apisReplies, problemReply, storedVersionReply } from '../../test/contractBodies.ts';

const REPO = join(import.meta.dirname, '../../../..');
const SPEC = 'spec_0123456789abcdef0123456789abcdef';
const CV = 'cv_0123456789abcdef0123456789abcdef';
const V1_FILE = `/api/datasets/${SPEC}/${CV}/files/${'c5'.repeat(32)}`;
const SITE_FILE = `/api/legacy-search/datasets/${SPEC}/${CV}/files/${'c5'.repeat(32)}`;
const V2_FILE = `/v2/datasets/${SPEC}/versions/${CV}/data?format=csv`;

let out: string;
let useDatasetDownload: typeof UseDatasetDownload;
let renderHook: typeof RenderHook;

before(async () => {
    out = await mkdtemp(join(tmpdir(), 'use-dataset-download-'));

    const file = join(out, 'useDatasetDownload.mjs');

    await build({
        stdin: {
            contents: [
                "export { useDatasetDownload } from './src/components/organisms/DataSearch/useDatasetDownload.ts';",
                "export { renderHook } from './src/lib/studio/test/hookRuntime.ts';",
            ].join('\n'),
            resolveDir: REPO,
            loader: 'ts',
        },
        absWorkingDir: REPO,
        bundle: true,
        platform: 'node',
        format: 'esm',
        outfile: file,
        alias: { '@': './src', react: './src/lib/studio/test/hookRuntime.ts' },
        // The API on the site's own origin.
        define: { 'process.env.NEXT_PUBLIC_SEARCH_API_BASE': '""' },
        logLevel: 'error',
    });

    ({ useDatasetDownload, renderHook } = await import(pathToFileURL(file).href));
});

after(async () => {
    await rm(out, { recursive: true, force: true });
});

const storedVersion = () =>
    storedVersionReply({
        id: CV,
        dataset: SPEC,
        files: { csv: { href: V2_FILE, bytes: 8, sha256: 'c5'.repeat(32), state: 'stored' } },
    });

const unreachable = () =>
    Response.json({ detail: 'The Datasets API is unreachable.' }, { status: 502 });

for (const [name, versions, version, opened, refused] of [
    ['/api', false, null, [SITE_FILE], null],
    [
        'a refused /api',
        false,
        unreachable,
        [],
        'The Datasets API is unreachable. Try again in a minute.',
    ],
    ['/v2', true, storedVersion, [V2_FILE], null],
    [
        'a refused /v2',
        true,
        () => problemReply(503, 'service_unavailable', { detail: 'The store could not be read.' }),
        [],
        'The store could not be read. Try again in a minute.',
    ],
] as const) {
    test(`${name} download opens its file through a download link, unrequested by the page`, async (t) => {
        const links: { href: string; download?: string }[] = [];
        const requests: string[] = [];
        const globals = {
            document: {
                createElement: () => {
                    const link = { href: '', click: () => links.push(link) } as {
                        href: string;
                        download?: string;
                        click: () => void;
                    };

                    return link;
                },
            },
            window: {
                addEventListener: () => {},
                removeEventListener: () => {},
                location: { assign: (href: string) => assert.fail(`the page left for ${href}`) },
            },
            localStorage: {
                getItem: () => JSON.stringify({ format: 'csv', bundle: false, enrichment: [] }),
                setItem: () => {},
            },
        };

        for (const [key, value] of Object.entries(globals)) {
            const own = Object.getOwnPropertyDescriptor(globalThis, key);

            Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
            t.after(() =>
                own
                    ? Object.defineProperty(globalThis, key, own)
                    : Reflect.deleteProperty(globalThis, key),
            );
        }

        t.mock.method(
            globalThis,
            'fetch',
            apisReplies(async (input: string | URL | Request, init?: RequestInit) => {
                const path = String(input);

                requests.push(`${init?.method ?? 'GET'} ${path}`);

                if (path === '/api/legacy-search/datasets') {
                    if (!versions && version) return version();

                    return Response.json({
                        content_version: CV,
                        artifacts: [{ url: V1_FILE, bytes: 8 }],
                    });
                }

                if (path === '/api/download-pin') return Response.json({});
                // The gateway follows the API's redirect to storage.
                if (path === V1_FILE) return new Response('a,b\n1,2\n');
                if (path.endsWith('/versions') && version) return version();

                throw new Error(`unscripted ${path}`);
            }),
        );

        const hook = renderHook(() => useDatasetDownload({ specId: SPEC, versions }));

        await hook.result().download();
        await hook.settle();
        hook.unmount();

        assert.equal(hook.result().error, refused);
        assert.equal(hook.result().downloading, false);
        assert.deepEqual(
            links.map(({ href, download }) => [href, download]),
            opened.map((href) => [href, '']),
        );
        assert.deepEqual(
            requests.filter((request) => request.startsWith('GET ')),
            [],
        );
    });
}
