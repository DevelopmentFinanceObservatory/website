import '../../test/serverModules.ts';

import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';

import type { AdmissionPlan } from '../../proxy/limitCounter.ts';

import { readLegacyDrawing } from '../../components/legacyDrawing.ts';
import { readPeriodMode } from '../liveBackend.ts';
import { apisReplies, problemReply } from '../../test/contractBodies.ts';

const APIS = 'https://apis.example.org';
const ID = 'cmp_00000000000000000000000002';
const TARGET = 'comp_00000000000000000000000002';
const FRAME = { spec_id: 'spec_a', content_version: 'cv_a' };
const DRAWING = {
    component_id: ID,
    revision: 3,
    resolved_payload: {
        component_id: ID,
        revision: 3,
        component: { type: 'table' },
        provenance: { inputs: [FRAME] },
    },
    fact_summary: {
        changed: [],
        series: [],
        series_cut: 0,
        window: null,
        unit: null,
        change: null,
        source_refs: null,
        order: null,
        defaults: [],
    },
    catalog_version: 'release',
    stored_intent: { frame_ref: FRAME, type: 'table' },
    period_mode: 'fixed',
    period_start: null,
    period_end: null,
    period_grain: null,
    latest_periods: null,
};

test('a legacy drawing reads the first-party route once, with no redirect, and keeps the original revision', async (t) => {
    const errors = t.mock.method(console, 'error', () => {});
    let originalRevision = 3;
    const calls: string[] = [];
    const backend = {
        base: APIS,
        fetch: apisReplies(async (url: string | URL | Request, init?: RequestInit) => {
            const path = new URL(String(url));

            assert.equal(path.origin, APIS);
            assert.equal(init?.redirect, 'error');
            calls.push(path.pathname + path.search);

            return Response.json({ ...DRAWING, revision: originalRevision });
        }),
    };

    assert.deepEqual(await readLegacyDrawing(backend, ID, 3), DRAWING);
    // A comp_ id answers the drawing of the card it maps from.
    assert.deepEqual(await readLegacyDrawing(backend, TARGET), DRAWING);
    assert.deepEqual(calls.splice(0), [
        `/internal/presentation/components/${ID}/legacy?revision=3`,
        `/internal/presentation/components/${TARGET}/legacy`,
    ]);

    originalRevision = 2;
    await assert.rejects(readLegacyDrawing(backend, ID, 3), { code: 'backend_invalid' });
    assert.deepEqual(
        errors.mock.calls.map((call) => call.arguments[1]),
        [{ component: ID, status: 200, code: 'backend_invalid' }],
    );
    // An 8-character share id names no card, so nothing is read.
    await assert.rejects(readLegacyDrawing(backend, 'Abcd1234'), { code: 'request_invalid' });
    assert.deepEqual(calls, [`/internal/presentation/components/${ID}/legacy?revision=3`]);
});

test('a refused legacy drawing logs its status and code, and a card with no component logs none', async (t) => {
    const errors = t.mock.method(console, 'error', () => {});

    for (const [status, code, logged] of [
        [401, 'unauthenticated', [{ component: ID, status: 401, code: 'unauthenticated' }]],
        [404, 'not_found', []],
    ] as const) {
        const fetchImpl = async () => problemReply(status, code);

        await assert.rejects(readLegacyDrawing({ base: APIS, fetch: fetchImpl }, ID, 3), {
            status,
            code,
        });
        assert.deepEqual(
            errors.mock.calls.map((call) => call.arguments[1]),
            logged,
        );
        errors.mock.resetCalls();
    }
});

test('a protected period read never falls back when the saved revision is missing or withdrawn', async (t) => {
    const calls: string[] = [];
    const ref = { component_id: ID, revision: 3 };
    let answer = () => Response.json(DRAWING);
    process.env.V2_COMPONENTS_ENABLED = 'true';
    t.after(() => delete process.env.V2_COMPONENTS_ENABLED);
    t.mock.method(console, 'error', () => {});

    const backend = {
        apisBase: APIS,
        fetch: async () => assert.fail('requested public v1'),
        firstPartyFetch: apisReplies(async (url: string | URL | Request) => {
            calls.push(new URL(String(url)).pathname);
            return answer();
        }),
    };

    assert.equal(await readPeriodMode(backend, ref), 'fixed');
    for (const [status, code] of [
        [404, 'not_found'],
        [410, 'version_withdrawn'],
    ] as const) {
        answer = () => problemReply(status, code);
        await assert.rejects(readPeriodMode(backend, ref), { status, code });
    }
    assert.deepEqual(calls, Array(3).fill(`/internal/presentation/components/${ID}/legacy`));
});

const studioPath = `/api/studio/components/${ID}`;
const downloadPath = `${studioPath}/revisions/3/data`;
const context = { params: Promise.resolve({ id: ID, revision: '3' }) };
const internal = `/internal/presentation/components/${ID}/legacy`;

const setStudioRoute = async (t: TestContext) => {
    const env = new Map(
        [
            'SEARCH_API_BASE',
            'V2_COMPONENTS_ENABLED',
            'LIVE_REFRESH_PRINCIPAL',
            'K_SERVICE',
            'CLOUD_RUN_JOB',
        ].map((name) => [name, process.env[name]]),
    );
    process.env.SEARCH_API_BASE = APIS;
    process.env.V2_COMPONENTS_ENABLED = 'true';
    process.env.LIVE_REFRESH_PRINCIPAL = 'studio-proof';
    delete process.env.K_SERVICE;
    delete process.env.CLOUD_RUN_JOB;
    t.after(() => {
        for (const [name, value] of env) {
            if (value === undefined) delete process.env[name];
            else process.env[name] = value;
        }
    });
    const { accessDeps } = await import('../../proxy/forward.ts');
    t.mock.method(accessDeps, 'visitorLimits', () => false);
    t.mock.method(accessDeps, 'admit', async (plan: AdmissionPlan) => ({
        refusedBy: null,
        verdicts: { minute: { allowed: true, limit: plan.minute.limit, remaining: 1, reset: 30 } },
    }));
    const { NextRequest } = await import('next/server.js');

    return (path: string) =>
        new NextRequest(`https://site.test${path}`, {
            headers: {
                authorization: 'Bearer browser-token',
                cookie: 'session=browser-cookie',
                'x-dfo-principal': 'browser-principal',
                'x-dfo-service-token': 'browser-proof',
            },
        });
};

test('Studio reads only the protected exact drawing with components enabled', async (t) => {
    const request = await setStudioRoute(t);
    const { GET } = await import('../../../app/api/v1/studio/components/[id]/route.ts');
    t.mock.method(console, 'error', () => {});
    const paths: string[] = [];
    let answer = () => Response.json(DRAWING);
    t.mock.method(
        globalThis,
        'fetch',
        apisReplies(async (input: string, options?: RequestInit) => {
            const path = new URL(input);
            assert.equal(path.origin, APIS);
            assert.equal(path.pathname, internal);
            assert.equal(path.search, '?revision=3');
            assert.equal(options?.redirect, 'manual');
            const headers = new Headers(options?.headers);
            assert.equal(headers.get('x-dfo-principal'), 'studio-proof');
            for (const name of ['authorization', 'cookie', 'x-dfo-service-token']) {
                assert.equal(headers.has(name), false);
            }
            paths.push(path.pathname);
            return answer();
        }),
    );

    const opened = await GET(request(`${studioPath}?revision=3`), context);
    assert.equal(opened.status, 200);
    assert.deepEqual(await opened.json(), DRAWING);
    assert.equal(opened.headers.get('cache-control'), 'private, no-store');

    answer = () => problemReply(410, 'version_withdrawn');
    const withheld = await GET(request(`${studioPath}?revision=3`), context);
    assert.equal(withheld.status, 410);
    assert.equal((await withheld.json()).code, 'version_withdrawn');

    answer = () => Response.json({ ...DRAWING, revision: 4 });
    const wrong = await GET(request(`${studioPath}?revision=3`), context);
    assert.equal(wrong.status, 502);
    assert.equal((await wrong.json()).code, 'transient_unavailable');

    const badQuery = await GET(request(`${studioPath}?revision=3&revision=4`), context);
    assert.equal(badQuery.status, 400);
    assert.deepEqual(paths, Array(3).fill(internal));
});

test('Studio streams each protected legacy export and keeps the rollback route', async (t) => {
    const request = await setStudioRoute(t);
    const { GET } =
        await import('../../../app/api/v1/studio/components/[id]/revisions/[revision]/data/route.ts');
    t.mock.method(console, 'error', () => {});
    const bytes = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x2a]);
    const types = {
        csv: 'text/csv',
        xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        parquet: 'application/vnd.apache.parquet',
    };
    const calls: string[] = [];
    let refusal = false;
    t.mock.method(
        globalThis,
        'fetch',
        apisReplies(async (input: string, options?: RequestInit) => {
            const path = new URL(input);
            const headers = new Headers(options?.headers);
            assert.equal(path.origin, APIS);
            calls.push(path.pathname + path.search);
            if (path.pathname === '/api/presentation/components/' + ID + '/revisions/3/data') {
                assert.equal(headers.has('x-dfo-principal'), false);
            } else {
                assert.equal(path.pathname, `${internal}/data`);
                assert.equal(headers.get('x-dfo-principal'), 'studio-proof');
                assert.equal(headers.has('authorization'), false);
                assert.equal(headers.has('cookie'), false);
                assert.equal(path.searchParams.get('revision'), '3');
            }
            if (refusal) return problemReply(404, 'not_found');

            const bundled = path.searchParams.get('bundle') === 'true';
            const format = path.searchParams.get('format') as keyof typeof types;
            return new Response(bytes, {
                headers: {
                    'content-type': bundled ? 'application/zip' : types[format],
                    'content-disposition': `attachment; filename="saved.${bundled ? 'zip' : format}"`,
                },
            });
        }),
    );

    for (const [format, bundle] of [
        ['csv', 'true'],
        ['xlsx', 'false'],
        ['parquet', 'false'],
    ] as const) {
        const result = await GET(
            request(`${downloadPath}?format=${format}&bundle=${bundle}`),
            context,
        );
        assert.equal(result.status, 200);
        assert.equal(
            result.headers.get('content-disposition'),
            `attachment; filename="saved.${bundle === 'true' ? 'zip' : format}"`,
        );
        assert.equal(result.headers.get('cache-control'), 'private, no-store');
        assert.deepEqual(new Uint8Array(await result.arrayBuffer()), bytes);
    }

    const badQuery = await GET(
        request(`${downloadPath}?format=csv&url=https://other.test`),
        context,
    );
    assert.equal(badQuery.status, 400);

    refusal = true;
    const missing = await GET(request(`${downloadPath}?format=csv&bundle=false`), context);
    assert.equal(missing.status, 404);
    assert.equal((await missing.json()).code, 'not_found');

    process.env.V2_COMPONENTS_ENABLED = 'false';
    refusal = false;
    const rollback = await GET(request(`${downloadPath}?format=csv&bundle=false`), context);
    assert.equal(rollback.status, 200);
    assert.deepEqual(new Uint8Array(await rollback.arrayBuffer()), bytes);
    assert.deepEqual(calls, [
        `${internal}/data?revision=3&format=csv&bundle=true`,
        `${internal}/data?revision=3&format=xlsx&bundle=false`,
        `${internal}/data?revision=3&format=parquet&bundle=false`,
        `${internal}/data?revision=3&format=csv&bundle=false`,
        `/api/presentation/components/${ID}/revisions/3/data?format=csv&bundle=false`,
    ]);
});
