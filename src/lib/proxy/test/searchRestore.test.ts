import '../../test/serverModules.ts';

import assert from 'node:assert/strict';
import test from 'node:test';

import { problemReply } from '../../test/contractBodies.ts';
import { contractExempt } from '../../test/contractReplies.ts';
import { placeCatalogueKenyaBody } from '../../search/test/fixtures/catalogue-bodies.ts';
import { encodeSearchState } from '../../search/permalink.ts';

const BASE = 'https://apis.test';
process.env.SEARCH_API_BASE = BASE;
process.env.V2_VERSIONS_ENABLED = 'true';
process.env.V2_SEARCH_ENABLED = 'true';
process.env.DFO_PRINCIPAL = 'site-publish';
process.env.LIVE_REFRESH_PRINCIPAL = 'refresh-only';
process.env.DFO_CALLER_PRINCIPAL = 'caller-proof';
process.env.CALLER_HMAC_KEY = 'test-hmac';
process.env.TRUSTED_PROXY_HOPS = '0';
process.env.EXPORT_ID_HMAC_KEY = 'test-export-key';

const { NextRequest } = await import('next/server.js');
const { GET } = await import('../../../app/api/search-catalogue/route.ts');
const { POST } = await import('../../../app/api/search-restore/route.ts');
const { gatewayDeps } = await import('../v2.ts');
const { exportDigest } = await import('../account.ts');
const { accountCaller, countedCaller } = await import('../caller.ts');

// What the gateway left to run after each response.
const afterResponse: (() => Promise<void>)[] = [];

gatewayDeps.afterResponse = (task) => void afterResponse.push(task);

const RESTORE = '/api/search-restore';
const UPSTREAM = `${BASE}/internal/search/restore`;
const state = {
    query: 'donor spending',
    edits: [
        {
            part: 0,
            variableText: 'ODA',
            entry: { entry_kind: 'parsed', part: { variable_text: 'ODA', entities: [] } },
        },
    ],
};
const permalink = await encodeSearchState(state);
const request = (
    body: unknown = { permalink },
    extras: Record<string, string> = {},
    path = RESTORE,
) =>
    new NextRequest(`https://site.test${path}`, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            Accept: 'text/event-stream',
            'Sec-Fetch-Site': 'same-origin',
            'X-Forwarded-For': '2001:db8:1:2ff::1',
            ...extras,
        },
        body: JSON.stringify(body),
    });

test('restore forwards only decoded edits and names the visitor with the gateway caller', async (t) => {
    const called: Headers[] = [];
    t.mock.method(gatewayDeps, 'sessionUser', async () => 'account');
    t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
        assert.equal(url, UPSTREAM);
        assert.equal(init.method, 'POST');
        assert.equal(init.redirect, 'manual');
        assert.deepEqual(JSON.parse(String(init.body)), state);
        const headers = new Headers(init.headers);
        called.push(headers);
        return new Response(': restore\n\n', {
            headers: { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' },
        });
    });

    const callers: Record<string, string>[] = [{ Cookie: 'session=site' }, {}];
    for (const headers of callers) {
        const response = await POST(
            request(
                { permalink },
                {
                    'X-DFO-Principal': 'forged',
                    'X-DFO-Caller': 'forged',
                    'X-DFO-Service-Token': 'forged',
                    Authorization: 'Bearer forged',
                    ...headers,
                },
            ),
        );
        assert.equal(response.status, 200);
        assert.equal(await response.text(), ': restore\n\n');
    }

    assert.deepEqual(
        called.map((h) => h.get('x-dfo-caller')),
        [
            accountCaller('account'),
            countedCaller(new Headers({ 'x-forwarded-for': '2001:db8:1:2ff::1' })),
        ],
    );
    for (const headers of called) {
        assert.equal(headers.get('x-dfo-principal'), 'refresh-only');
        assert.equal(headers.get('x-dfo-caller-principal'), 'caller-proof');
        assert.equal(headers.get('x-dfo-surface'), 'website');
        assert.equal(headers.has('x-dfo-service-token'), false);
        assert.notEqual(headers.get('authorization'), 'Bearer forged');
    }

    // The signed-in visitor's restore writes an account line, the guest's none.
    const lines: { path: string; user_hash: string }[] = [];
    t.mock.method(console, 'log', (line: string) => lines.push(JSON.parse(line)));
    await Promise.all(afterResponse.map((task) => task()));
    assert.deepEqual(
        lines.map(({ path, user_hash }) => [path, user_hash]),
        [[RESTORE, exportDigest('account', 'test-export-key')]],
    );
});

test('restore refuses invalid, oversized, foreign and disabled requests without sending a Search call', async (t) => {
    const send = t.mock.method(globalThis, 'fetch', async () => new Response(null));
    const bomb = await encodeSearchState({ query: 'A'.repeat(65_536), edits: [] });

    for (const bad of [
        request({ permalink: '' }),
        request({ permalink: bomb }),
        request({ permalink: 'x'.repeat(100_000) }),
        request({ permalink }, {}, `${RESTORE}?anything=1`),
        request({ permalink }, { 'Content-Encoding': 'gzip' }),
    ]) {
        const response = await POST(bad);
        assert.equal(response.status, 400);
        assert.equal((await response.json()).code, 'request_invalid');
    }
    assert.equal(
        (await POST(request({ permalink }, { 'Content-Type': 'text/plain' }))).status,
        415,
    );
    assert.equal(
        (await POST(request({ permalink }, { 'Sec-Fetch-Site': 'cross-site' }))).status,
        404,
    );

    t.after(() => {
        process.env.V2_SEARCH_ENABLED = 'true';
    });
    process.env.V2_SEARCH_ENABLED = 'false';
    assert.equal((await POST(request())).status, 404);
    assert.equal(send.mock.callCount(), 0);
});

test('restore relays a stale edit refusal exactly and refuses a redirect', async (t) => {
    t.mock.method(console, 'error', () => {});
    const stale = {
        type: 'about:blank',
        title: 'Search needs correction',
        status: 400,
        code: 'request_invalid',
        action: 'fix',
        detail: 'The edited part has changed.',
    };
    let next = problemReply(400, 'request_invalid', stale);
    const send = t.mock.method(globalThis, 'fetch', async () => next);
    const refused = await POST(request());
    assert.equal(refused.status, 400);
    assert.deepEqual(await refused.json(), stale);

    next = contractExempt(
        new Response(null, {
            status: 307,
            headers: { Location: 'https://elsewhere.test/restore' },
        }),
        'The private endpoint unexpectedly redirects, and the website refuses it.',
    );
    const redirected = await POST(request());
    assert.equal(redirected.status, 502);
    assert.equal(send.mock.callCount(), 2);
});

test('a publish principal cannot stand in for the refresh grant', async (t) => {
    t.mock.method(console, 'error', () => {});
    const sent = t.mock.method(globalThis, 'fetch', async () => new Response(null));
    delete process.env.LIVE_REFRESH_PRINCIPAL;
    t.after(() => {
        process.env.LIVE_REFRESH_PRINCIPAL = 'refresh-only';
    });

    assert.equal((await POST(request())).status, 502);
    assert.equal(sent.mock.callCount(), 0);
});

test('scoped catalogue uses the private read and rejects unsupported browser input', async (t) => {
    const direct = (query: string, site = 'same-origin') =>
        new NextRequest(`https://site.test/api/search-catalogue?${query}`, {
            headers: { 'Sec-Fetch-Site': site, 'X-DFO-Principal': 'forged' },
        });
    const fetched = t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
        assert.equal(url, `${BASE}/internal/search/catalogue?place=country%2FKEN`);
        assert.equal(init.method, 'GET');
        assert.equal(init.redirect, 'manual');
        assert.equal(new Headers(init.headers).get('x-dfo-principal'), 'refresh-only');
        return Response.json(placeCatalogueKenyaBody, { headers: { 'cache-control': 'no-store' } });
    });
    for (const bad of [
        '',
        'place=',
        'other=country%2FKEN',
        'place=country%2FKEN&place=country%2FGHA',
    ]) {
        const response = await GET(direct(bad));
        assert.equal(response.status, 400);
        assert.equal((await response.json()).code, 'request_invalid');
    }
    assert.equal((await GET(direct('place=country%2FKEN', 'cross-site'))).status, 404);
    assert.equal(fetched.mock.callCount(), 0);

    const catalogue = await GET(direct('place=country%2FKEN'));
    assert.equal(catalogue.status, 200);
    assert.deepEqual(await catalogue.json(), placeCatalogueKenyaBody);
    assert.equal(fetched.mock.callCount(), 1);
});
