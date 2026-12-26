/**
 * `downloadAllowance` counts a download click as the proxy counts any
 * anonymous site call: per visitor with a valid visitor token, else on the
 * address's cookieless count, and names the tier it spent and, on a 429,
 * whose count refused it.
 */
import '../../test/serverModules.ts';

import assert from 'node:assert/strict';
import test from 'node:test';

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

test('the exact historical reader authenticates only to the API and validates the signed URL', async (t) => {
    const { readExactHistoricalFile } = await import('../storedFile.ts');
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
    assert.equal(seen.length, 3);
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
    let mode: 'ok' | 'withdrawn' | 'missing' | 'redirect' = 'ok';
    t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
        requested.push({ url: String(input), headers: new Headers(init?.headers) });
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
    mode = 'missing';
    assert.equal(((await resolveRetiredArtifact(path, request)) as { status: number }).status, 404);
    mode = 'redirect';
    assert.equal(((await resolveRetiredArtifact(path, request)) as { status: number }).status, 502);
    assert.equal(requested.length, 4);
});

test('v2 search resolves an absolute legacy link privately even before retirement', async (t) => {
    const { resolveRetiredArtifact } = await import('../storedFile.ts');
    const saved = { ...process.env };
    process.env.SEARCH_API_BASE = 'https://apis.test';
    process.env.LIVE_REFRESH_PRINCIPAL = 'refresh-secret';
    process.env.V2_SEARCH_ENABLED = 'true';
    process.env.V2_VERSIONS_ENABLED = 'true';
    delete process.env.V1_ROUTE_RETIREMENTS;
    t.after(() => {
        process.env = saved;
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
