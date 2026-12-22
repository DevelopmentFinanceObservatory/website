/**
 * GET /cms-images/<file>: what it answers for each answer of Sanity's CDN,
 * with the CDN stubbed through the global `fetch`.
 */
import '../../test/serverModules.ts';

import assert from 'node:assert/strict';
import { test } from 'node:test';

const { createImageHandler } = await import('../imageRoute.ts');

const FILE = 'f1d2d2f924e986ac86fdf7b36c94bcdf32beec15-1000x800.jpg';
const CDN = `https://cdn.sanity.io/images/abc123/development/${FILE}?rect=0,0,800,800&w=500`;

/** The route's answer for `file` cut to a square, with the CDN answering
 *  through `cdn`, the copy showing FILE so cut, and draft mode `previewing`. */
const serve = async (
    cdn: (url: string, init: RequestInit) => Promise<Response>,
    file = FILE,
    previewing = false,
) => {
    const fetchBefore = globalThis.fetch;
    const urls: string[] = [];
    const handler = createImageHandler({
        sanity: () => ({ projectId: 'abc123', dataset: 'development' }),
        held: (src) => src === `/cms-images/${FILE}?rect=0,0,800,800&w=500`,
        previewing: async () => previewing,
    });

    globalThis.fetch = ((url: string, init: RequestInit) => {
        urls.push(url);

        return cdn(url, init);
    }) as typeof fetch;

    try {
        const res = await handler(
            new Request(
                `https://developmentfinance.org/cms-images/${file}?rect=0%2C0%2C800%2C800&w=500`,
            ),
            file,
        );

        return { res, urls };
    } finally {
        globalThis.fetch = fetchBefore;
    }
};

test('an image is served from the site with a year of cache and a policy that runs no script', async () => {
    const { res, urls } = await serve(
        async () => new Response('jpeg', { headers: { 'Content-Type': 'image/jpeg' } }),
    );

    assert.deepEqual(urls, [CDN]);
    assert.equal(res.status, 200);
    assert.equal(await res.text(), 'jpeg');
    assert.equal(res.headers.get('content-type'), 'image/jpeg');
    assert.equal(res.headers.get('cache-control'), 'public, max-age=31536000, immutable');
    assert.match(res.headers.get('content-security-policy') ?? '', /sandbox/);
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
});

test('a failed, missing, or non-image answer is never cached', async () => {
    for (const [cdn, status] of [
        [async () => new Response('gone', { status: 404 }), 404],
        [async () => new Response('down', { status: 503 }), 502],
        [async () => new Response('<html>', { headers: { 'Content-Type': 'text/html' } }), 502],
        [() => Promise.reject(new TypeError('fetch failed')), 502],
    ] as const) {
        const { res } = await serve(cdn);

        assert.equal(res.status, status);
        assert.equal(res.headers.get('cache-control'), 'no-store');
    }
});

test('an address the readers would not ask for reaches no CDN', async () => {
    const { res, urls } = await serve(async () => new Response('x'), 'not-an-image.jpg');

    assert.equal(res.status, 404);
    assert.deepEqual(urls, []);
});

test('an image no copy shows is served in draft mode alone', async () => {
    const other = 'e242ed3bffccdf271b7fbaf34ed72d089537b42f-1000x800.jpg';
    const cdn = async () => new Response('jpeg', { headers: { 'Content-Type': 'image/jpeg' } });

    assert.equal((await serve(cdn, other)).res.status, 404);
    assert.equal((await serve(cdn, other, true)).res.status, 200);
});

test('a CDN that does not start its answer in 10 seconds is a 502', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });

    const answer = serve(
        (_url, { signal }) =>
            new Promise((_resolve, reject) => {
                signal?.addEventListener('abort', () => reject(signal.reason));
            }),
    );

    // Let the route reach its fetch before the clock moves.
    await new Promise((resolve) => setImmediate(resolve));
    t.mock.timers.tick(10_000);

    assert.equal((await answer).res.status, 502);
});
