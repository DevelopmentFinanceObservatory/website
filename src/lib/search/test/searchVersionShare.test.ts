/**
 * createSearchVersionShare (createVersionShare.ts) as the share route calls it: the
 * real composition of createVersionShare, versionShareDeps and
 * createOwnedShare, bundled with the database, the shares backend and the
 * API base stubbed. The stubbed backend names no caller, so the caller on
 * the create is the one createSearchVersionShare names (endCallerOf).
 */
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { after, before, test } from 'node:test';

import { build } from 'esbuild';
import { contractExempt } from '../../test/contractReplies.ts';
import { COMPONENT_BASE, componentJson, storedVersionReply } from '../../test/contractBodies.ts';

// The caller settings caller.ts reads at import, in the bundle and here.
process.env.DFO_CALLER_PRINCIPAL = 'principal-secret';
process.env.CALLER_HMAC_KEY = 'caller-key';
process.env.TRUSTED_PROXY_HOPS = '0';

const { accountCaller, CALLER_HEADER, CALLER_PRINCIPAL_HEADER, SURFACE_HEADER } =
    await import('../../proxy/caller.ts');

const REPO = join(import.meta.dirname, '../../../..');
const BASE = 'https://apis.test';
const SPEC = 'spec_0123456789abcdef0123456789abcdef';
const COMPONENT = 'comp_00000000000000000000000001';
const CV = 'cv_0123456789abcdef0123456789abcdef';

type Sent = { url: string; method: string; headers: Headers; body: unknown };

type Harness = { db: unknown; fetch: typeof fetch };

const harness = {} as Harness;

(globalThis as { searchVersionShareTest?: Harness }).searchVersionShareTest = harness;

const STUBS: Record<string, string> = {
    // Read on each use, so each test sets its own.
    '@/lib/db': `
        export const db = new Proxy({}, {
            get: (_target, key) => globalThis.searchVersionShareTest.db[key],
        });`,
    '@/lib/chat/shareStore': `
        export const getShare = async () => null;
        export const componentShareToken = async () => 'visitor-proof';
        export const makeShare = async () => ({ id: 'v1' });
        export const sharesBackendFor = () => ({
            base: '${BASE}',
            fetch: (...args) => globalThis.searchVersionShareTest.fetch(...args),
            nameCaller: () => {},
        });`,
    './datasetsFetch.ts': `export const datasetsFetch = (...args) => globalThis.searchVersionShareTest.fetch(...args);`,
    '@/lib/searchApi': `export const searchApiBase = () => '${BASE}';`,
};

let out: string;
let createSearchVersionShare: (
    incoming: Headers,
    userId: string | null,
    request: unknown,
) => Promise<{ id: string }>;

before(async () => {
    // Inside the repo, so the bundle's external packages resolve from its
    // node_modules.
    await mkdir(join(REPO, 'node_modules/.cache'), { recursive: true });
    out = await mkdtemp(join(REPO, 'node_modules/.cache/search-version-share-'));

    const file = join(out, 'searchShare.mjs');

    await build({
        entryPoints: [join(REPO, 'src/lib/search/createVersionShare.ts')],
        absWorkingDir: REPO,
        bundle: true,
        platform: 'node',
        format: 'esm',
        outfile: file,
        alias: { '@': './src' },
        packages: 'external',
        plugins: [
            {
                name: 'stubs',
                setup(stubBuild) {
                    stubBuild.onResolve(
                        { filter: /^(?:@\/|\.\/datasetsFetch\.ts$)/ },
                        ({ path }) => (path in STUBS ? { path, namespace: 'stub' } : undefined),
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

    ({ createSearchVersionShare } = await import(pathToFileURL(file).href));
});

after(async () => {
    await rm(out, { recursive: true, force: true });
});

// The fence read finds the account unfenced, and the token write keeps it.
const db = {
    select: () => ({ from: () => ({ where: () => ({ limit: async () => [{ id: 'owner' }] }) }) }),
    insert: () => ({
        select: () => ({
            onConflictDoUpdate: () => ({ returning: async () => [{ shareId: 'Ab12Cd34' }] }),
        }),
    }),
};

test('switching native writes off rolls v2 search creation back to the legacy shares API', async (t) => {
    process.env.V2_COMPONENTS_ENABLED = 'true';
    delete process.env.V2_COMPONENT_SHARE_WRITES_ENABLED;
    t.after(() => {
        delete process.env.V2_COMPONENTS_ENABLED;
    });
    const sent: Sent[] = [];

    harness.db = db;
    harness.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
        const body = typeof init?.body === 'string' ? JSON.parse(init.body) : null;

        sent.push({
            url: String(input),
            method: init?.method ?? 'GET',
            headers: new Headers(init?.headers),
            body,
        });

        return Response.json({ id: 'Ab12Cd34', write_token: body?.write_token }, { status: 201 });
    }) as typeof fetch;

    const created = await createSearchVersionShare(
        new Headers({ 'x-forwarded-for': '203.0.113.7' }),
        'owner',
        {
            mode: 'snapshot',
            query: 'aid to Chad',
            parts: [{ partIndex: 0, dataset: SPEC, question: 'aid', version: CV }],
        },
    );

    assert.deepEqual(created, { id: 'Ab12Cd34' });
    assert.deepEqual(
        sent.map(({ method, url }) => `${method} ${url}`),
        [`POST ${BASE}/api/presentation/shares`],
    );

    const [create] = sent;

    assert.equal(create?.headers.get(CALLER_HEADER), accountCaller('owner'));
    assert.equal(create?.headers.get(CALLER_PRINCIPAL_HEADER), 'principal-secret');
    assert.equal(create?.headers.get(SURFACE_HEADER), 'website');
    assert.deepEqual((create?.body as { answer: unknown }).answer, {
        query: 'aid to Chad',
        parts: [{ part_index: 0, dataset: SPEC, question: 'aid', version: CV }],
    });
});

for (const mode of ['live', 'snapshot'] as const) {
    test(`a native ${mode} share writes one answer page and captures missing versions only for snapshots`, async (t) => {
        process.env.V2_COMPONENTS_ENABLED = 'true';
        process.env.V2_COMPONENT_SHARE_WRITES_ENABLED = 'true';
        t.after(() => {
            delete process.env.V2_COMPONENTS_ENABLED;
            delete process.env.V2_COMPONENT_SHARE_WRITES_ENABLED;
        });

        const sent: Sent[] = [];
        harness.db = db;
        harness.fetch = async (input, init) => {
            const url = String(input);
            const body = typeof init?.body === 'string' ? JSON.parse(init.body) : null;
            sent.push({
                url,
                method: init?.method ?? 'GET',
                headers: new Headers(init?.headers),
                body,
            });

            if (url === `${BASE}/v2/datasets/${SPEC}/versions`) {
                return storedVersionReply({ id: CV, dataset: SPEC });
            }
            assert.equal(url, `${BASE}/v2/components`);

            return contractExempt(
                componentJson(
                    {
                        ...COMPONENT_BASE,
                        id: COMPONENT,
                        kind: 'page',
                        items: [],
                        live: mode === 'live',
                        answer: {
                            query: body.answer.query,
                            parts: body.answer.parts.map((part: { version?: string }) => ({
                                ...part,
                                ...(part.version && {
                                    artifact_digest: `sha256:${'d'.repeat(64)}`,
                                }),
                            })),
                        },
                    },
                    { status: 201 },
                ),
                'the pinned contract predates native answer pages',
            );
        };

        const incoming = new Headers({
            'idempotency-key': 'native-search-submit',
            'x-forwarded-for': '203.0.113.7',
        });
        const request = {
            mode,
            query: 'aid to Chad',
            parts: [
                { partIndex: 2, dataset: SPEC, question: null, version: null },
                { partIndex: 1, dataset: SPEC, question: 'aid', version: CV },
                { partIndex: 0, dataset: SPEC, question: null, version: null },
            ],
        };

        assert.deepEqual(await createSearchVersionShare(incoming, 'owner', request), {
            id: COMPONENT,
        });
        assert.deepEqual(
            sent.map(({ method, url }) => `${method} ${url}`),
            [
                ...(mode === 'snapshot' ? [`POST ${BASE}/v2/datasets/${SPEC}/versions`] : []),
                `POST ${BASE}/v2/components`,
            ],
        );

        const create = sent.at(-1)!;
        assert.equal(create.headers.get('authorization'), 'Bearer visitor-proof');
        assert.equal(create.headers.get(CALLER_HEADER), accountCaller('owner'));
        assert.match(create.headers.get('idempotency-key') ?? '', /^[A-Za-z0-9_-]{43}$/);
        assert.deepEqual(create.body, {
            kind: 'page',
            answer: {
                query: 'aid to Chad',
                parts: [null, 'aid', null].map((question, part_index) => ({
                    part_index,
                    dataset: SPEC,
                    question,
                    ...(mode === 'snapshot' && { version: CV }),
                })),
            },
        });

        await createSearchVersionShare(incoming, 'owner', request);
        assert.equal(
            sent.at(-1)?.headers.get('idempotency-key'),
            create.headers.get('idempotency-key'),
        );
    });
}

test('a native create returning 404 never retries through the legacy shares API', async (t) => {
    process.env.V2_COMPONENTS_ENABLED = 'true';
    process.env.V2_COMPONENT_SHARE_WRITES_ENABLED = 'true';
    t.after(() => {
        delete process.env.V2_COMPONENTS_ENABLED;
        delete process.env.V2_COMPONENT_SHARE_WRITES_ENABLED;
    });

    const seen: string[] = [];
    harness.fetch = async (input) => {
        seen.push(String(input));
        return contractExempt(
            Response.json({ code: 'not_found' }, { status: 404 }),
            'a missing component create route during rollout',
        );
    };

    await assert.rejects(
        createSearchVersionShare(new Headers(), null, {
            mode: 'live',
            query: 'aid',
            parts: [{ partIndex: 0, dataset: SPEC, question: null, version: CV }],
        }),
        { code: 'not_found' },
    );
    assert.deepEqual(seen, [`${BASE}/v2/components`]);
});
