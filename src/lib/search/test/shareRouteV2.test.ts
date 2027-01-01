/**
 * POST /api/share (src/app/api/share/route.ts) for a v2 answer's share
 * (`identity_version: 2`), stored through createSearchVersionShare. The route is
 * bundled with its platform and store modules stubbed, and its request readers
 * are the real ones.
 */
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { after, before, test } from 'node:test';

import { build } from 'esbuild';

const REPO = join(import.meta.dirname, '../../../..');

const STUBS: Record<string, string> = {
    'next/server': `
        export const after = () => {};
        export const NextResponse = { json: (body, init) => new Response(JSON.stringify(body), { status: 200, ...init }) };`,
    '@/lib/auth/session': 'export const getUser = async () => null;',
    '@/lib/chat/apisShares': 'export class SharesError extends Error {}',
    '@/lib/chat/makeStudioShare': 'export const makeStudioShare = async () => ({ id: "x" });',
    '@/lib/chat/shareRefusal': `
        export const sharesRefusal = () => new Response(null, { status: 500 });
        export const sharesReadFailure = sharesRefusal;`,
    '@/lib/chat/shareMode':
        'export const readStudioShareRequest = () => null; export const shareCreateProps = () => ({});',
    '@/lib/chat/shareStore':
        'export const getShare = async () => null; export const ownLinks = async () => []; export const makeShare = async () => ({ id: "x" }); export const slotDepsFor = () => ({});',
    '@/lib/chat/studioShare': `
        export const buildStudioShare = async () => null;
        export const studioShareRefusal = () => new Response(null, { status: 500 });
        export const readShareJson = async (body) => JSON.parse(await new Response(body).text());`,
    '@/lib/proxy/problem': `
        export const problem = ({ status, code, detail, retryable, extra }) => new Response(JSON.stringify({ code, detail, retryable, ...extra }), { status });
        export const requestInvalidProblem = (detail) => new Response(JSON.stringify({ code: 'request_invalid', detail }), { status: 400 });
        export const unauthorizedProblem = () => new Response(null, { status: 401 });`,
    '@/lib/proxy/requestLog': 'export const logAccount = async () => {};',
    '@/lib/events/track': 'export const track = async () => {}; export const userWho = () => ({});',
    '@/lib/search/createVersionShare': `
        export const createSearchVersionShare = async (_headers, _user, request) => {
            if (request.query === 'refused on route 8') throw globalThis.shareRouteFailure;
            globalThis.shareRouteCreated.push(request);
            return { id: 'v2' };
        };`,
};

let out: string;
let POST: (request: Request) => Promise<Response>;
const created: unknown[] = [];

(globalThis as { shareRouteCreated?: unknown[] }).shareRouteCreated = created;

before(async () => {
    out = await mkdtemp(join(tmpdir(), 'share-route-v2-'));

    const file = join(out, 'route.mjs');

    await build({
        entryPoints: [join(REPO, 'src/app/api/share/route.ts')],
        absWorkingDir: REPO,
        bundle: true,
        platform: 'node',
        format: 'esm',
        outfile: file,
        alias: { '@': './src' },
        plugins: [
            {
                name: 'stubs',
                setup(stubBuild) {
                    stubBuild.onResolve({ filter: /^(@\/|next\/server$)/ }, ({ path }) =>
                        path in STUBS ? { path, namespace: 'stub' } : undefined,
                    );
                    stubBuild.onLoad({ filter: /.*/, namespace: 'stub' }, ({ path }) => ({
                        contents: STUBS[path],
                        loader: 'js',
                    }));
                },
            },
        ],
        logLevel: 'error',
    });

    ({ POST } = await import(pathToFileURL(file).href));
});

after(async () => {
    await rm(out, { recursive: true, force: true });
});

const shareBody = (query = 'aid to Chad') =>
    JSON.stringify({
        kind: 'search',
        identity_version: 2,
        mode: 'snapshot',
        query,
        parts: [{ partIndex: 0, dataset: 'spec_0123456789abcdef', question: 'aid' }],
    });

const share = (body = shareBody()) =>
    POST(
        new Request('https://site/api/share', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body,
        }),
    );

// What createSearchVersionShare throws for the 'refused on route 8' query.
const failWith = (failure: Error) => {
    (globalThis as { shareRouteFailure?: Error }).shareRouteFailure = failure;
};

test('a v2 share is stored by its datasets', async () => {
    const res = await share();

    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { id: 'v2' });
    assert.deepEqual(created, [
        {
            mode: 'snapshot',
            query: 'aid to Chad',
            parts: [
                { partIndex: 0, dataset: 'spec_0123456789abcdef', question: 'aid', version: null },
            ],
        },
    ]);
});

test("a route 8 refusal in the share's retry reaches the share box as its upstream_code", async () => {
    failWith(
        Object.assign(new Error('The version request answered 422'), { code: 'too_many_rows' }),
    );

    const { postVersionShare } = await import('../v2/versionOpen.ts');
    const result = await postVersionShare(
        JSON.parse(shareBody('refused on route 8')),
        (url, init) => POST(new Request(`https://site${url}`, init)),
    );

    assert.ok('refused' in result);
    assert.equal(result.refused, 'too_many_rows');
    assert.equal(result.retryable, false);
});

test('a share body from a page older than the v2 search answers that the route is removed', async () => {
    const body = JSON.stringify({
        kind: 'search',
        mode: 'live',
        query: 'aid',
        parts: [
            {
                partIndex: 0,
                variableText: 'aid',
                specId: `spec_${'0'.repeat(32)}`,
                identity: {},
                operations: [],
                definition: {},
            },
        ],
    });

    const res = await share(body);

    assert.equal(res.status, 410);
    assert.equal(((await res.json()) as { code: string }).code, 'route_removed');
});

test('a failed dataset read says whether asking again can succeed', async () => {
    const rows: [Error, boolean][] = [
        [Object.assign(new Error('spec_id_mismatch'), { retryable: false }), false],
        [Object.assign(new Error('transient_unavailable'), { retryable: true }), true],
        [new DOMException('The call timed out.', 'TimeoutError'), true],
        [new TypeError('fetch failed', { cause: new Error('ECONNREFUSED') }), true],
        [new TypeError('x is not a function'), false],
    ];

    for (const [failure, retryable] of rows) {
        failWith(failure);

        const res = await share(shareBody('refused on route 8'));

        assert.equal(res.status, 502, failure.message);
        assert.equal(((await res.json()) as { retryable: boolean }).retryable, retryable);
    }
});
