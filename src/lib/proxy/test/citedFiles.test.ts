import '../../test/serverModules.ts';

import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';

// Before the modules under test, which load next/cache.
import '../../test/nextCacheStub.ts';
import { CACHE, problemReply, versionFacts } from '../../test/contractBodies.ts';
import { contractExempt } from '../../test/contractReplies.ts';
import { slotRead } from '../../studio/test/fixtures/component-read.ts';
import { setEnv, withMetadata } from '../../test/siteProof.ts';
import contract from '../route-tombstones.json' with { type: 'json' };

const { NextRequest } = await import('next/server.js');
const { accessDeps } = await import('../forward.ts');
const { CITED_FILE_PATHS } = await import('../citedFiles.ts');
const datasets = await import('../../../app/api/v1/[[...path]]/route.ts');
const presentation = await import('../../../app/api/presentation/[...path]/route.ts');

const spec = `spec_${'1'.repeat(32)}`;
const cv = `cv_${'2'.repeat(32)}`;
const ops = `ops_${'3'.repeat(32)}`;
const ocv = `ocv_${'4'.repeat(32)}`;
const digest = `sha256:${'5'.repeat(64)}`;
const exported = `exp_${'6'.repeat(32)}`;
const card = 'cmp_0123456789ABCDEFGHJKMNPQRS';
const signed = 'https://storage.googleapis.com/example/file';
const stored = `/internal/presentation/datasets/${spec}/versions/${cv}`;
const computed = `/internal/presentation/datasets/${ops}/versions/${ocv}`;

const serve = (t: TestContext, answer: (path: string) => Response): string[] => {
    const calls: string[] = [];

    setEnv(t, { SEARCH_API_BASE: 'https://apis.test', K_SERVICE: 'website' });
    t.mock.method(accessDeps, 'visitorLimits', () => false);
    t.mock.method(accessDeps, 'admit', async () => ({ refusedBy: null, verdicts: {} }));
    t.mock.method(
        globalThis,
        'fetch',
        withMetadata(async (input: string | URL | Request) => {
            const { pathname, search } = new URL(String(input));

            calls.push(pathname + search);

            const reply = answer(pathname);

            return pathname.startsWith('/internal/presentation/exports/')
                ? contractExempt(reply, 'the pinned contract does not have this route')
                : reply;
        }),
    );

    return calls;
};

const get = (path: string, headers?: HeadersInit) => {
    const request = new NextRequest(`https://site.test${path}`, { headers });

    return path.startsWith('/api/presentation/')
        ? presentation.GET(request)
        : datasets.GET(request);
};
const file = () => Response.json({ url: signed }, { headers: { 'cache-control': 'no-store' } });

test('every cited address is one the contract retired', () => {
    const retired = new Set(contract.routes.map(({ path }) => path));

    assert.deepEqual(
        Object.values(CITED_FILE_PATHS).filter((path) => !retired.has(path)),
        [],
    );
});

test('a cited file address redirects to the stored file', async (t) => {
    const calls = serve(t, file);

    for (const [path, read] of [
        [
            `/datasets/${spec}/${cv}/files/${digest}`,
            `${stored}/files/${encodeURIComponent(digest)}`,
        ],
        [`/datasets/${spec}/${cv}/file`, `${stored}/download?format=csv&bundle=true`],
        [
            `/datasets/${spec}/${cv}/file?format=xlsx&bundle=false&layout=frame`,
            `${stored}/download?format=xlsx&bundle=false&layout=frame`,
        ],
        [
            `/datasets/derived/${ops}/${ocv}/files/${digest}`,
            `${computed}/files/${encodeURIComponent(digest)}`,
        ],
        [
            `/datasets/derived/${ops}/${ocv}/file?format=parquet`,
            `${computed}/download?format=parquet&bundle=true`,
        ],
        [`/datasets/exports/${exported}`, `/internal/presentation/exports/${exported}`],
    ] as const) {
        for (const prefix of ['/api', '/api/v1']) {
            calls.length = 0;
            const answer = await get(prefix + path, { origin: 'https://reader.test' });

            assert.equal(answer.status, 302, path);
            assert.equal(answer.headers.get('location'), signed);
            assert.equal(answer.headers.get('cache-control'), 'no-store');
            assert.equal(answer.headers.get('access-control-allow-origin'), '*');
            assert.deepEqual(calls, [read]);
        }
    }
});

test('an address of a bundle that is not stored gives the bundle of v2, and the CSV of a version v2 does not know', async (t) => {
    const facts = `/v2/datasets/${spec}/versions/${cv}`;
    let known = true;
    let refusal: [number, string] = [404, 'version_unknown'];
    const calls: string[] = serve(t, (path) => {
        if (path === facts && known) {
            const bundle = { href: `${facts}/data?format=bundle`, state: 'stored' };

            return Response.json(versionFacts({ dataset: spec, id: cv, files: { bundle } }), {
                headers: { 'cache-control': CACHE.short },
            });
        }
        if (path === `${facts}/data`) {
            return new Response(null, {
                status: 302,
                headers: { Location: signed, 'cache-control': 'no-store' },
            });
        }

        if (path === facts) return problemReply(...refusal);

        return calls.at(-1)?.endsWith('bundle=false')
            ? file()
            : problemReply(404, 'version_unknown');
    });
    const reads = async () => {
        calls.length = 0;
        const answer = await get(`/api/datasets/${spec}/${cv}/file`);

        assert.equal(answer.headers.get('location'), signed);
        assert.equal(answer.headers.get('access-control-allow-origin'), '*');

        return calls;
    };

    assert.deepEqual(await reads(), [
        `${stored}/download?format=csv&bundle=true`,
        facts,
        `${facts}/data?format=bundle`,
    ]);
    known = false;
    refusal = [410, 'version_expired'];
    assert.equal((await reads()).at(-1), `${stored}/download?format=csv&bundle=false`);
    refusal = [404, 'version_unknown'];
    assert.deepEqual(await reads(), [
        `${stored}/download?format=csv&bundle=true`,
        facts,
        `${stored}/download?format=csv&bundle=false`,
    ]);
});

test('an address of an xlsx bundle that is not stored gives the stored plain file', async (t) => {
    const calls: string[] = serve(t, () =>
        calls.at(-1)?.endsWith('bundle=false') ? file() : problemReply(404, 'version_unknown'),
    );
    const answer = await get(`/api/datasets/${spec}/${cv}/file?format=xlsx`);

    assert.equal(answer.headers.get('location'), signed);
});

test('a file that is not stored is written by v2 for a dataset version, and is gone for a result', async (t) => {
    serve(t, () => problemReply(404, 'version_unknown'));

    const v2 = `/v2/datasets/${spec}/versions/${cv}/data`;

    for (const [query, written] of [
        ['?format=xlsx&bundle=False', `${v2}?format=xlsx`],
        ['?format=parquet', `${v2}?format=parquet`],
    ]) {
        const answer = await get(`/api/datasets/${spec}/${cv}/file${query}`);

        assert.equal(answer.status, 302);
        assert.equal(answer.headers.get('location'), written);
    }

    for (const path of [
        `/api/datasets/${spec}/${cv}/files/${digest}`,
        `/api/datasets/${spec}/${cv}/file`,
        // v2 writes no frame under these names.
        `/api/datasets/${spec}/${cv}/file?bundle=false&layout=frame`,
        `/api/datasets/derived/${ops}/${ocv}/file`,
        `/api/datasets/${ops}/${ocv}/file`,
        `/api/datasets/exports/${exported}`,
    ]) {
        const answer = await get(path);

        assert.equal(answer.status, 410, path);
        assert.equal((await answer.json()).code, 'route_removed');
    }
});

test('withdrawn data stays closed at its file addresses, and a failed read can be tried again', async (t) => {
    let reply = () => problemReply(410, 'version_withdrawn');
    serve(t, () => reply());

    for (const path of [
        `/api/datasets/${spec}/${cv}/file`,
        `/api/datasets/${spec}/${cv}/files/${digest}`,
        `/api/datasets/exports/${exported}`,
    ]) {
        const answer = await get(path);

        assert.equal(answer.status, 410, path);
        assert.equal((await answer.json()).code, 'version_withdrawn');
    }

    reply = () => problemReply(403, 'licence_not_redistributable');
    const forbidden = await get(`/api/datasets/exports/${exported}`);

    assert.equal(forbidden.status, 410);

    reply = () => problemReply(503, 'service_unavailable');
    const failed = await get(`/api/datasets/${spec}/${cv}/file`);

    assert.equal(failed.status, 502);
    assert.equal((await failed.json()).retryable, true);
});

test('a file address with a selection of its own is refused without a read', async (t) => {
    const calls = serve(t, file);
    const answer = await get(`/api/datasets/${spec}/${cv}/file?format=csv&group_by=recipient`);

    assert.equal(answer.status, 410);
    assert.deepEqual(calls, []);
});

test("a saved card's data address gives the file of its revision", async (t) => {
    const calls = serve(
        t,
        () =>
            new Response('a,b\n', {
                headers: { 'content-type': 'text/csv', 'cache-control': 'no-store' },
            }),
    );
    const answer = await get(`/api/presentation/components/${card}/revisions/2/data?bundle=false`);

    assert.equal(answer.status, 200);
    assert.equal(await answer.text(), 'a,b\n');
    assert.deepEqual(calls, [
        `/internal/presentation/components/${card}/legacy/data?revision=2&format=csv&bundle=false`,
    ]);
});

test("a share slot's data address gives the rows of a card that its page shows, and of no other", async (t) => {
    const share = '/internal/presentation/shares/Ab3dEf7h';
    const frame = { spec_id: spec, content_version: cv };
    const calls = serve(t, (path) =>
        path === share
            ? Response.json(
                  {
                      id: 'Ab3dEf7h',
                      kind: 'card',
                      mode: 'snapshot',
                      revision: 1,
                      title: 'Aid',
                      slots: [1, 2].map((slot) => ({
                          slot,
                          card: { component_id: card, revision: 2, frame },
                          served_since: '2026-11-28T00:00:00Z',
                      })),
                      payload: { widgets: [{ id: 'aid', kind: 'chart', turn: 1, slot: 0 }] },
                      created_at: '2026-11-28T00:00:00Z',
                  },
                  { headers: { 'cache-control': 'no-store' } },
              )
            : contractExempt(
                  path === `${share}/slots/1`
                      ? Response.json(slotRead(card, 2, frame))
                      : new Response('rows', { headers: { 'content-type': 'text/csv' } }),
                  'only the relay of the body is tested',
              ),
    );
    const open = await get('/api/presentation/shares/Ab3dEf7h/slots/1/data');

    assert.equal(open.status, 200);
    assert.equal(await open.text(), 'rows');
    assert.equal(open.headers.get('access-control-allow-origin'), '*');
    assert.equal(calls.at(-1), `${share}/slots/1/data?format=json&bundle=false`);

    const frameOnly = await get(
        `/api/presentation/shares/Ab3dEf7h/slots/1/data?spec_id=${spec}&content_version=${cv}`,
    );

    assert.equal(frameOnly.status, 200);
    assert.match(calls.at(-1) ?? '', new RegExp(`component_id=${card}&revision=2`));

    calls.length = 0;
    const closed = await get('/api/presentation/shares/Ab3dEf7h/slots/2/data?format=csv');

    assert.equal(closed.status, 410);
    assert.equal((await closed.json()).code, 'route_removed');
    assert.ok(calls.every((path) => !path.includes('/data')));
});

test('a slot address that names a frame alone answers as its share does where it shows no card', async (t) => {
    const query = `?spec_id=${spec}&content_version=${cv}&revision=2`;
    let code = 'version_withdrawn';

    serve(t, () => problemReply(code === 'not_found' ? 404 : 410, code));

    for (code of ['version_withdrawn', 'not_found']) {
        const answer = await get(`/api/presentation/shares/Ab3dEf7i/slots/1/data${query}`);

        assert.equal(answer.status, 410);
        assert.equal(
            (await answer.json()).code,
            code === 'not_found' ? 'route_removed' : 'version_withdrawn',
        );
    }
});
