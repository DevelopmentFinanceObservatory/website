/**
 * `downloadAllowance` counts a download click as the proxy counts any
 * anonymous site call: per visitor with a valid visitor token, else on the
 * address's cookieless count, and names the tier it spent and, on a 429,
 * whose count refused it.
 */
import '../../test/serverModules.ts';

import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';

import { problemReply } from '../../test/contractBodies.ts';
import { contractExempt } from '../../test/contractReplies.ts';

import type { NextRequest } from 'next/server';

const { downloadAllowance } = await import('../storedFile.ts');
const { accessDeps } = await import('../../proxy/forward.ts');
const { BACKSTOP_LIMITS, COOKIELESS_LIMITS, LIMITS } = await import('../../proxy/rateLimit.ts');
const { mintVisitorToken, visitorKey } = await import('../../proxy/visitor.ts');

test('downloadAllowance: counts per visitor with a valid visitor token, else on the cookieless count', async (t) => {
    const callerKey = process.env.CALLER_HMAC_KEY;
    const original = { ...accessDeps };

    process.env.CALLER_HMAC_KEY = 'download-test-key';
    t.after(() => {
        Object.assign(accessDeps, original);

        if (callerKey === undefined) {
            delete process.env.CALLER_HMAC_KEY;
        } else {
            process.env.CALLER_HMAC_KEY = callerKey;
        }
    });

    const log: string[] = [];
    let allowed = true;
    const verdict = (limit: number) => ({ allowed, limit, remaining: allowed ? 1 : 0, reset: 30 });

    accessDeps.hitAddress = async (surface, _ip, limit) => {
        log.push(`address:${surface}:${limit}`);

        return verdict(limit);
    };
    // Logs the counts of each plan, the call's own then the address's
    // backstop, and refuses on the call's own count when `allowed` is false.
    accessDeps.admit = async (plan) => {
        const [surface, kind] = plan.minute.key.split(':');

        log.push(
            `${kind === 'visitor' ? 'visitor' : 'cookieless'}:${surface}:${plan.minute.limit}`,
        );

        for (const counter of [plan.backstop, plan.day, plan.ceiling]) {
            if (counter) {
                log.push(
                    counter === plan.backstop
                        ? `backstop:${surface}:${counter.limit}`
                        : `daily:${counter.key}:${counter.limit}`,
                );
            }
        }

        return {
            refusedBy: allowed ? null : 'minute',
            verdicts: { minute: verdict(plan.minute.limit) },
        };
    };
    // Logged so the assertions below show the daily allowance is never spent.
    accessDeps.hitDaily = async (counterKey, limit) => {
        log.push(`daily:${counterKey}:${limit}`);

        return verdict(limit);
    };

    const click = (headers: Record<string, string> = {}) =>
        downloadAllowance(
            new Request('http://site.test/s/abc/download', { headers }) as unknown as NextRequest,
        );
    const cookie = `dfo_v=${mintVisitorToken(visitorKey('download-test-key'), Date.now())}`;

    const visitor = await click({ cookie });
    const cookieless = await click();

    assert.equal(visitor.refusal, undefined);
    assert.equal(visitor.headers['x-dfo-limit-tier'], 'visitor');
    assert.equal(cookieless.refusal, undefined);
    assert.equal(cookieless.headers['x-dfo-limit-tier'], 'address');
    assert.deepEqual(log, [
        `visitor:api:${LIMITS.api}`,
        `backstop:api:${BACKSTOP_LIMITS.api}`,
        `cookieless:api:${COOKIELESS_LIMITS.api}`,
        `backstop:api:${BACKSTOP_LIMITS.api}`,
    ]);

    allowed = false;

    const refused = await click();
    const refusedVisitor = await click({ cookie });

    assert.equal(refused.refusal?.status, 429);
    assert.equal((await refused.refusal!.json()).code, 'rate_limited');
    assert.equal(refused.headers['Retry-After'], '30');
    // Whose count refused the click, which the share download's text names.
    assert.equal(refused.scope, 'address');
    assert.equal(refusedVisitor.scope, 'visitor');
});

test('historical downloads authenticate only to the API and validate their signed URLs', async (t) => {
    const { readExactHistoricalFile, readHistoricalVersionDownload } =
        await import('../storedFile.ts');
    const before = {
        base: process.env.SEARCH_API_BASE,
        principal: process.env.LIVE_REFRESH_PRINCIPAL,
    };
    process.env.SEARCH_API_BASE = 'https://apis.test';
    process.env.LIVE_REFRESH_PRINCIPAL = 'refresh-secret';
    t.after(() => {
        if (before.base === undefined) delete process.env.SEARCH_API_BASE;
        else process.env.SEARCH_API_BASE = before.base;
        if (before.principal === undefined) delete process.env.LIVE_REFRESH_PRINCIPAL;
        else process.env.LIVE_REFRESH_PRINCIPAL = before.principal;
    });
    const specId = `spec_${'a'.repeat(32)}`;
    const contentVersion = `cv_${'b'.repeat(32)}`;
    const digest = `sha256:${'c'.repeat(64)}`;
    const seen: { url: string; headers: Headers; redirect: RequestRedirect | undefined }[] = [];
    let body = { url: 'https://storage.googleapis.com/bucket/exact?signature=test' };
    t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
        seen.push({
            url: String(input),
            headers: new Headers(init?.headers),
            redirect: init?.redirect,
        });
        return Response.json(body, { headers: { 'cache-control': 'no-store' } });
    });
    assert.deepEqual(await readExactHistoricalFile({ specId, contentVersion, digest }), body);
    assert.equal(
        seen[0]?.url,
        `https://apis.test/internal/presentation/datasets/${specId}/versions/${contentVersion}/files/${encodeURIComponent(digest)}`,
    );
    assert.equal(seen[0]?.headers.get('x-dfo-principal'), 'refresh-secret');
    assert.equal(seen[0]?.redirect, 'manual');
    assert.deepEqual(await readHistoricalVersionDownload({ specId, contentVersion }), body);
    assert.equal(
        seen[1]?.url,
        `https://apis.test/internal/presentation/datasets/${specId}/versions/${contentVersion}/download`,
    );
    assert.equal(seen[1]?.headers.get('x-dfo-principal'), 'refresh-secret');
    assert.equal(seen[1]?.redirect, 'manual');
    body = { url: 'https://storage.googleapis.com.attacker.test/file' };
    assert.equal(
        'status' in (await readExactHistoricalFile({ specId, contentVersion, digest })),
        true,
    );
    body = { url: 'http://storage.googleapis.com/file' };
    assert.equal(
        'status' in (await readExactHistoricalFile({ specId, contentVersion, digest })),
        true,
    );
    assert.deepEqual(await readHistoricalVersionDownload({ specId, contentVersion }), {
        status: 502,
        message: 'The file could not be read',
    });
    assert.deepEqual(await readHistoricalVersionDownload({ specId, contentVersion: '../latest' }), {
        status: 404,
        message: 'No stored file for this version',
    });
    assert.equal(seen.length, 5);
});

test('a retired malformed artifact path fails closed without contacting v1', async (t) => {
    const { resolveRetiredArtifact } = await import('../storedFile.ts');
    const old = process.env.V1_ROUTE_RETIREMENTS;
    process.env.V1_ROUTE_RETIREMENTS = '["datasets"]';
    t.after(() => {
        if (old === undefined) delete process.env.V1_ROUTE_RETIREMENTS;
        else process.env.V1_ROUTE_RETIREMENTS = old;
    });
    let sent = false;
    t.mock.method(globalThis, 'fetch', async () => {
        sent = true;
        throw new Error('unexpected');
    });
    const request = new Request('https://site.test/a');
    const result = await resolveRetiredArtifact(
        '/api/datasets/spec_a/cv_b/files/sha256:bad',
        request,
    );
    assert.deepEqual(result, { status: 404, message: 'No stored file for this version' });
    assert.equal(sent, false);
});

test('retired exact links use first-party access and never forward caller credentials', async (t) => {
    const { resolveRetiredArtifact } = await import('../storedFile.ts');
    const previous = {
        base: process.env.SEARCH_API_BASE,
        principal: process.env.LIVE_REFRESH_PRINCIPAL,
        retired: process.env.V1_ROUTE_RETIREMENTS,
    };
    process.env.SEARCH_API_BASE = 'https://apis.test';
    process.env.LIVE_REFRESH_PRINCIPAL = 'refresh-secret';
    process.env.V1_ROUTE_RETIREMENTS = '["datasets"]';
    t.after(() => {
        for (const [key, value] of Object.entries({
            SEARCH_API_BASE: previous.base,
            LIVE_REFRESH_PRINCIPAL: previous.principal,
            V1_ROUTE_RETIREMENTS: previous.retired,
        })) {
            if (value === undefined) delete process.env[key];
            else process.env[key] = value;
        }
    });
    const spec = `spec_${'a'.repeat(32)}`;
    const version = `cv_${'b'.repeat(32)}`;
    const digest = `sha256:${'c'.repeat(64)}`;
    const requested: { url: string; headers: Headers }[] = [];
    let mode: 'ok' | 'withdrawn' | 'replaced' | 'missing' | 'redirect' = 'ok';
    const successor = `/v2/datasets/${spec}/versions/cv_${'f'.repeat(32)}`;
    t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
        requested.push({ url: String(input), headers: new Headers(init?.headers) });
        if (mode === 'replaced') {
            return contractExempt(
                problemReply(410, 'version_replaced', {
                    next: [{ method: 'GET', href: successor }],
                }),
                'The saved-file API starts sending version_replaced after this consumer deploys.',
            );
        }
        if (mode === 'redirect')
            return contractExempt(
                new Response(null, {
                    status: 302,
                    headers: { location: 'https://attacker.test/' },
                }),
                'A broken upstream must not redirect first-party credentials.',
            );
        if (mode === 'withdrawn' || mode === 'missing')
            return new Response(
                JSON.stringify({
                    type: `https://docs.developmentfinance.org/codes/${mode === 'missing' ? 'version_unknown' : 'version_withdrawn'}`,
                    status: mode === 'missing' ? 404 : 410,
                    code: mode === 'missing' ? 'version_unknown' : 'version_withdrawn',
                    action: mode === 'missing' ? 'fix' : 'stop',
                }),
                {
                    status: mode === 'missing' ? 404 : 410,
                    headers: {
                        'content-type': 'application/problem+json',
                        'cache-control': 'no-store',
                    },
                },
            );
        return Response.json(
            { url: 'https://storage.googleapis.com/b/exact?signature=test' },
            { headers: { 'cache-control': 'no-store' } },
        );
    });
    const request = new Request('https://site.test/a', {
        headers: { authorization: 'Bearer user-secret', cookie: 'private=1' },
    });
    const path = `/api/datasets/${spec}/${version}/files/${digest}`;
    assert.deepEqual(await resolveRetiredArtifact(path, request), {
        url: 'https://storage.googleapis.com/b/exact?signature=test',
    });
    assert.equal(requested[0]?.headers.get('authorization'), null);
    assert.equal(requested[0]?.headers.get('cookie'), null);
    assert.equal(requested[0]?.headers.get('x-dfo-principal'), 'refresh-secret');
    assert.ok(requested[0]?.url.includes('/internal/presentation/'));
    mode = 'withdrawn';
    assert.equal(((await resolveRetiredArtifact(path, request)) as { status: number }).status, 410);
    mode = 'replaced';
    assert.partialDeepStrictEqual(await resolveRetiredArtifact(path, request), {
        status: 410,
        code: 'version_replaced',
        next: [{ method: 'GET', href: successor }],
    });
    mode = 'missing';
    assert.equal(((await resolveRetiredArtifact(path, request)) as { status: number }).status, 404);
    mode = 'redirect';
    assert.equal(((await resolveRetiredArtifact(path, request)) as { status: number }).status, 502);
    assert.equal(requested.length, 5);
});

test('a replaced standalone archive download returns its successor as a separate read', async (t) => {
    const env = {
        SEARCH_API_BASE: 'https://apis.test',
        LIVE_REFRESH_PRINCIPAL: 'refresh-secret',
        V2_VERSIONS_ENABLED: 'true',
        V2_SEARCH_ENABLED: 'true',
    };
    const saved = Object.keys(env).map((key) => [key, process.env[key]] as const);
    Object.assign(process.env, env);
    t.after(() => {
        for (const [key, value] of saved) {
            if (value === undefined) delete process.env[key];
            else process.env[key] = value;
        }
    });
    t.mock.method(accessDeps, 'visitorLimits', () => false);
    t.mock.method(accessDeps, 'admit', async () => ({ refusedBy: null, verdicts: {} }));

    const spec = `spec_${'a'.repeat(32)}`;
    const cv = `cv_${'b'.repeat(32)}`;
    const facts = `/v2/datasets/${spec}/versions/${cv}`;
    const archive = `/internal/presentation/datasets/${spec}/versions/${cv}/download`;
    const next = [{ method: 'GET', href: `/v2/datasets/${spec}/versions/cv_${'f'.repeat(32)}` }];
    const calls: string[] = [];
    t.mock.method(globalThis, 'fetch', async (input: string | URL, init?: RequestInit) => {
        const path = new URL(input).pathname;
        calls.push(path);
        if (path === facts) return problemReply(404, 'version_unknown');

        assert.equal(path, archive);
        assert.equal(new Headers(init?.headers).get('x-dfo-principal'), 'refresh-secret');
        return contractExempt(
            problemReply(410, 'version_replaced', { next }),
            'The saved-file API starts sending version_replaced after this consumer deploys.',
        );
    });

    const { NextRequest } = await import('next/server.js');
    const { GET } = await import('../../../app/api/version-download/[spec]/[cv]/route.ts');
    const request = new NextRequest(`https://site.test/api/version-download/${spec}/${cv}`);
    const reply = await GET(request, { params: Promise.resolve({ spec, cv }) });

    assert.equal(reply.status, 410);
    assert.equal(reply.headers.get('location'), null);
    assert.partialDeepStrictEqual(await reply.json(), { code: 'version_replaced', next });
    assert.deepEqual(calls, [facts, archive]);
});

for (const mode of ['unmapped', 'replaced', 'archived-replaced', 'captured'] as const) {
    test(`a historical share download keeps its exact saved reference (${mode})`, async (t) => {
        const env = {
            SEARCH_API_BASE: 'https://apis.test',
            LIVE_REFRESH_PRINCIPAL: 'refresh-secret',
            V2_VERSIONS_ENABLED: 'true',
            V2_SEARCH_ENABLED: 'true',
        };
        const saved = Object.keys(env).map((key) => [key, process.env[key]] as const);
        Object.assign(process.env, env);
        t.after(() => {
            for (const [key, value] of saved) {
                if (value === undefined) delete process.env[key];
                else process.env[key] = value;
            }
        });
        t.mock.method(accessDeps, 'visitorLimits', () => false);
        t.mock.method(accessDeps, 'admit', async () => ({ refusedBy: null, verdicts: {} }));

        // The route reads share metadata inside a Next request scope.
        const hook = registerHooks({
            resolve(specifier, context, nextResolve) {
                return specifier === 'next/headers'
                    ? {
                          shortCircuit: true,
                          url: 'data:text/javascript,export const headers = async () => new Headers()',
                      }
                    : nextResolve(specifier, context);
            },
        });
        t.after(() => hook.deregister());

        const id = 'OldS1234';
        const spec = `spec_${'a'.repeat(32)}`;
        const cv = `cv_${'b'.repeat(32)}`;
        const digest = `sha256:${'c'.repeat(64)}`;
        const metadata = `/internal/presentation/shares/${id}`;
        const facts = `/v2/datasets/${spec}/versions/${cv}`;
        const archived = `/internal/presentation/datasets/${spec}/versions/${cv}`;
        const exact = `${archived}/files/${encodeURIComponent(digest)}`;
        const successor = `/v2/datasets/${spec}/versions/cv_${'f'.repeat(32)}`;
        const signed = 'https://storage.googleapis.com/bucket/saved.csv?sig=example';
        const calls: string[] = [];
        t.mock.method(globalThis, 'fetch', async (input: string | URL, init?: RequestInit) => {
            const url = new URL(input);
            const path = url.pathname;
            calls.push(path);
            assert.equal(url.origin, env.SEARCH_API_BASE);

            if (path === metadata)
                return Response.json(
                    {
                        id,
                        kind: 'search',
                        mode: 'snapshot',
                        title: 'Saved aid',
                        revision: 1,
                        slots: [],
                        created_at: '2026-10-25T00:00:00Z',
                        payload: {
                            query: 'Saved aid',
                            parts: [
                                {
                                    part_index: 0,
                                    spec_id: spec,
                                    content_version: cv,
                                    artifact_digest: mode === 'captured' ? digest : null,
                                },
                            ],
                        },
                    },
                    { headers: { 'cache-control': 'no-store' } },
                );

            if (path === facts) {
                return mode === 'replaced'
                    ? problemReply(410, 'version_replaced', {
                          detail: 'Private upstream details',
                          next: [
                              { method: 'GET', href: `${successor}?token=private` },
                              { method: 'GET', href: successor },
                          ],
                      })
                    : problemReply(404, 'version_unknown');
            }
            assert.equal(path, mode === 'captured' ? exact : `${archived}/download`);
            assert.equal(
                new Headers(init?.headers).get('x-dfo-principal'),
                env.LIVE_REFRESH_PRINCIPAL,
            );
            assert.equal(new Headers(init?.headers).get('authorization'), null);
            assert.equal(init?.redirect, 'manual');
            if (mode === 'archived-replaced') {
                return contractExempt(
                    problemReply(410, 'version_replaced', {
                        next: [{ method: 'GET', href: successor }],
                    }),
                    'The saved-file API starts sending version_replaced after this consumer deploys.',
                );
            }
            return Response.json({ url: signed }, { headers: { 'cache-control': 'no-store' } });
        });

        const { NextRequest } = await import('next/server.js');
        const { GET } = await import('../../../app/s/[id]/download/route.ts');
        const request = new NextRequest(`https://site.test/s/${id}/download?part=0`, {
            headers: { authorization: 'Bearer browser-secret' },
        });
        const reply = await GET(request, { params: Promise.resolve({ id }) });
        assert.equal(reply.headers.get('cache-control'), 'no-store');
        if (mode === 'replaced' || mode === 'archived-replaced') {
            assert.equal(reply.status, 410);
            assert.equal(reply.headers.get('location'), null);
            const body = await reply.text();
            assert.ok(body.split('\n').includes(`The replacement version: ${successor}`), body);
            assert.doesNotMatch(body, /Private upstream details|token=private/);
            assert.deepEqual(calls, [
                metadata,
                facts,
                ...(mode === 'archived-replaced' ? [`${archived}/download`] : []),
            ]);
        } else {
            assert.equal(reply.status, 302);
            assert.equal(reply.headers.get('location'), signed);
            assert.deepEqual(calls, [
                metadata,
                facts,
                mode === 'captured' ? exact : `${archived}/download`,
            ]);
        }
    });
}

test('v2 search resolves an absolute legacy link privately even before retirement', async (t) => {
    const { resolveRetiredArtifact } = await import('../storedFile.ts');
    const names = [
        'SEARCH_API_BASE',
        'LIVE_REFRESH_PRINCIPAL',
        'V2_SEARCH_ENABLED',
        'V2_VERSIONS_ENABLED',
        'V1_ROUTE_RETIREMENTS',
    ];
    const saved = new Map(names.map((name) => [name, process.env[name]]));
    process.env.SEARCH_API_BASE = 'https://apis.test';
    process.env.LIVE_REFRESH_PRINCIPAL = 'refresh-secret';
    process.env.V2_SEARCH_ENABLED = 'true';
    process.env.V2_VERSIONS_ENABLED = 'true';
    delete process.env.V1_ROUTE_RETIREMENTS;
    t.after(() => {
        for (const [name, value] of saved) {
            if (value === undefined) delete process.env[name];
            else process.env[name] = value;
        }
    });
    const calls: string[] = [];
    t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL) => {
        calls.push(String(input));
        return Response.json(
            { url: 'https://storage.googleapis.com/b/file' },
            { headers: { 'cache-control': 'no-store' } },
        );
    });
    const spec = `spec_${'a'.repeat(32)}`;
    const cv = `cv_${'b'.repeat(32)}`;
    const digest = `sha256:${'c'.repeat(64)}`;
    const request = new Request('https://site.test/a');
    const result = await resolveRetiredArtifact(
        `https://untrusted.test/api/v1/datasets/${spec}/${cv}/files/${digest}`,
        request,
    );
    assert.deepEqual(result, { url: 'https://storage.googleapis.com/b/file' });
    assert.deepEqual(calls, [
        `https://apis.test/internal/presentation/datasets/${spec}/versions/${cv}/files/${encodeURIComponent(digest)}`,
    ]);
});

test('the exact historical reader only accepts media links from the configured local stack', async (t) => {
    const { readExactHistoricalFile } = await import('../storedFile.ts');
    const keys = ['SEARCH_API_BASE', 'LIVE_REFRESH_PRINCIPAL', 'K_SERVICE', 'CLOUD_RUN_JOB'];
    const before = new Map(keys.map((key) => [key, process.env[key]]));
    t.after(() => {
        for (const [key, value] of before) {
            if (value === undefined) delete process.env[key];
            else process.env[key] = value;
        }
    });
    delete process.env.K_SERVICE;
    delete process.env.CLOUD_RUN_JOB;
    process.env.LIVE_REFRESH_PRINCIPAL = 'refresh-secret';

    const ip = 'http://127.0.0.1:58083';
    const localhost = 'http://localhost:58083';
    const media = '/download/storage/v1/b/dfo-local-working/o/folder%2Fsha256%3Aabcd?alt=media';
    const args = {
        specId: `spec_${'a'.repeat(32)}`,
        contentVersion: `cv_${'b'.repeat(32)}`,
        digest: 'c'.repeat(64),
    };
    let url = '';
    let answered = 0;
    t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
        const path = new URL(String(input));
        if (path.hostname === 'metadata.google.internal') {
            const claims = Buffer.from(
                JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 3600 }),
            ).toString('base64url');
            return new Response(`mock.${claims}.signature`);
        }
        assert.equal(path.origin, process.env.SEARCH_API_BASE);
        assert.match(path.pathname, /^\/internal\/presentation\/datasets\//);
        assert.equal(init?.redirect, 'manual');
        answered++;
        return Response.json({ url }, { headers: { 'cache-control': 'no-store' } });
    });

    for (const base of [ip, localhost]) {
        process.env.SEARCH_API_BASE = base;
        url = `${base}${media}`;
        assert.deepEqual(await readExactHistoricalFile(args), { url });
    }
    url +=
        '&response-content-type=text%2Fcsv&response-content-disposition=attachment%3B%20filename%3D%22capture.csv%22';
    assert.deepEqual(await readExactHistoricalFile(args), { url });

    for (const [base, candidate] of [
        ['https://apis.test', `${ip}${media}`],
        [ip, `${localhost}${media}`],
        [ip, `${ip}/api/datasets?alt=media`],
        [ip, `${ip}${media.replace('%2F', '/')}`],
        [ip, `${ip}${media.replace('folder%2F', '%2e%2e%2f')}`],
        [ip, `${ip}${media.replace('media', 'json')}`],
        [ip, `${ip}${media}&alt=media`],
        [ip, `${ip}${media}&next=https%3A%2F%2Fother.test`],
        [ip, `${ip}${media}#fragment`],
        [ip, `http://user:pass@127.0.0.1:58083${media}`],
        ['http://127.0.0.1:8083', `http://127.0.0.1:8083${media}`],
    ]) {
        process.env.SEARCH_API_BASE = base;
        url = candidate!;
        assert.equal(
            ((await readExactHistoricalFile(args)) as { status: number }).status,
            502,
            candidate,
        );
    }

    process.env.SEARCH_API_BASE = ip;
    url = `${ip}${media}`;
    for (const deployed of ['K_SERVICE', 'CLOUD_RUN_JOB']) {
        process.env[deployed] = 'deployed';
        assert.equal(((await readExactHistoricalFile(args)) as { status: number }).status, 502);
        delete process.env[deployed];
    }
    url = 'https://storage.googleapis.com/bucket/capture?signature=test';
    assert.deepEqual(await readExactHistoricalFile(args), { url });
    assert.equal(answered, 17);
});
