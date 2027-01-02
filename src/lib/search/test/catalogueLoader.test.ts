/**
 * `catalogueLoader.ts`: a 200 catalogue is cached for five minutes under its
 * path. Any other answer is not cached, and the loader itself holds off for
 * a minute before it reads again.
 */
import assert from 'node:assert/strict';
import test, { beforeEach } from 'node:test';

// Before catalogueLoader.ts, which loads next/cache.
import { nextCache } from '../../test/nextCacheStub.ts';
import { loadSearchCatalogue } from '../catalogueLoader.ts';

import { wholeCatalogueBody } from './fixtures/catalogue-bodies.ts';

process.env.SEARCH_API_BASE = 'https://apis.example.org';

const json = (body: unknown, status = 200): Response =>
    new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
    });

beforeEach(nextCache.clear);

test('a 200 catalogue is read once, no-store, and cached for five minutes', async (t) => {
    const fetchMock = t.mock.method(globalThis, 'fetch', async () => json(wholeCatalogueBody));

    assert.deepEqual(await loadSearchCatalogue(), wholeCatalogueBody);
    assert.deepEqual(await loadSearchCatalogue(), wholeCatalogueBody);

    assert.equal(fetchMock.mock.callCount(), 1);
    assert.equal(
        String(fetchMock.mock.calls[0]!.arguments[0]),
        'https://apis.example.org/api/search/catalogue',
    );
    assert.equal((fetchMock.mock.calls[0]!.arguments[1] as RequestInit).cache, 'no-store');
    assert.deepEqual(
        [...nextCache.stored.values()].map((entry) => entry.revalidate),
        [300],
    );
});

for (const [label, answer] of [
    ['a 503', async () => json({ code: 'busy' }, 503)],
    ['a 404', async () => json({ code: 'not_found' }, 404)],
    [
        'a failed request',
        async (): Promise<Response> => {
            throw new TypeError('fetch failed');
        },
    ],
] as const) {
    test(`after ${label} nothing is cached and the next read waits a minute`, async (t) => {
        t.mock.timers.enable({ apis: ['Date'], now: 1_800_000_000_000 });
        t.mock.method(console, 'warn', () => {});

        let failing = true;
        const fetchMock = t.mock.method(globalThis, 'fetch', async () =>
            failing ? answer() : json(wholeCatalogueBody),
        );

        assert.equal(await loadSearchCatalogue(), null);
        assert.equal(nextCache.stored.size, 0);

        t.mock.timers.tick(59_999);
        assert.equal(await loadSearchCatalogue(), null);
        assert.equal(fetchMock.mock.callCount(), 1);

        failing = false;
        t.mock.timers.tick(1);
        assert.deepEqual(await loadSearchCatalogue(), wholeCatalogueBody);
        assert.equal(fetchMock.mock.callCount(), 2);
        assert.equal(nextCache.stored.size, 1);
    });
}

test('v2 reads the whole catalogue with the refresh grant and keeps the rollback cache separate', async (t) => {
    const calls: { url: string; proof: string | null }[] = [];
    process.env.V2_SEARCH_ENABLED = 'true';
    process.env.V2_VERSIONS_ENABLED = 'true';
    process.env.LIVE_REFRESH_PRINCIPAL = 'refresh-only';
    t.after(() => {
        delete process.env.V2_SEARCH_ENABLED;
        delete process.env.V2_VERSIONS_ENABLED;
        delete process.env.LIVE_REFRESH_PRINCIPAL;
    });
    t.mock.method(globalThis, 'fetch', async (url: string, init?: RequestInit) => {
        calls.push({ url, proof: new Headers(init?.headers).get('x-dfo-principal') });
        const emptyOrigin = { indicators: 0, datasets: 0, publishers: 0 };
        const internalBody = {
            ...wholeCatalogueBody,
            counts: {
                ...wholeCatalogueBody.counts,
                by_origin: { dfo: emptyOrigin, data_commons: emptyOrigin, un: emptyOrigin },
            },
        };

        return Response.json(url.includes('/internal/') ? internalBody : wholeCatalogueBody, {
            headers: { 'cache-control': 'no-store' },
        });
    });

    assert.deepEqual(await loadSearchCatalogue(), wholeCatalogueBody);
    assert.deepEqual(await loadSearchCatalogue(), wholeCatalogueBody);
    assert.deepEqual(calls, [
        { url: 'https://apis.example.org/internal/search/catalogue', proof: 'refresh-only' },
    ]);

    process.env.V2_SEARCH_ENABLED = 'false';
    assert.deepEqual(await loadSearchCatalogue(), wholeCatalogueBody);
    assert.deepEqual(calls.slice(1), [
        { url: 'https://apis.example.org/api/search/catalogue', proof: null },
    ]);
});
