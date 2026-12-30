import assert from 'node:assert/strict';
import test from 'node:test';

import { artifactHref, pinDownloadedVersion } from '../searchClient.ts';
import { THIS_VERSION_WITHDRAWN, WITHDRAWN_TEXT } from '../withdrawn.ts';

const jsonResponse = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
    });

for (const [name, answers, outcome, attempts, warnings] of [
    ['a 200 pins on the first attempt', [200], 'pinned', 1, 0],
    ['a 5xx then a 200 pins on the second attempt', [503, 200], 'pinned', 2, 0],
    ['a network error then a 200 pins on the second attempt', ['offline', 200], 'pinned', 2, 0],
    ['a 4xx is final and is not retried', [429], 'failed', 1, 1],
    ['a 5xx on every attempt gives up after three', [500, 502, 503], 'failed', 3, 1],
    ['a network error on every attempt gives up after three', ['a', 'b', 'c'], 'failed', 3, 1],
] as const) {
    test(`pinDownloadedVersion: ${name}`, async (t) => {
        const calls: { url: string; init: RequestInit }[] = [];
        const warn = t.mock.method(console, 'warn', () => {});
        const queue: (number | string)[] = [...answers];

        t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
            calls.push({ url, init });

            const next = queue.shift();

            if (typeof next === 'string') {
                throw new Error(next);
            }

            return jsonResponse(next ?? 500, {});
        });

        const req = {
            specId: 'spec_a1',
            contentVersion: 'cv_b2',
            definition: { spec_id: 'spec_a1' },
        };

        assert.equal(await pinDownloadedVersion(req, { retryDelaysMs: [0, 0] }), outcome);
        assert.equal(calls.length, attempts);
        assert.equal(warn.mock.callCount(), warnings);
        assert.equal(calls[0]!.url, '/api/download-pin');
        assert.equal(calls[0]!.init.method, 'POST');
        assert.deepEqual(JSON.parse(String(calls[0]!.init.body)), req);
    });
}

test('pinDownloadedVersion: withdrawn data fails the download, so its file link is not opened', async (t) => {
    t.mock.method(console, 'warn', () => {});

    for (const [detail, message] of [
        [THIS_VERSION_WITHDRAWN, THIS_VERSION_WITHDRAWN],
        ['spec_a1 was taken down', WITHDRAWN_TEXT],
    ] as const) {
        const fetchMock = t.mock.method(globalThis, 'fetch', async () =>
            jsonResponse(410, { code: 'version_withdrawn', detail }),
        );

        await assert.rejects(
            pinDownloadedVersion(
                { specId: 'spec_a1', contentVersion: 'cv_b2', definition: null },
                { retryDelaysMs: [0, 0] },
            ),
            { code: 'version_withdrawn', message },
        );
        assert.equal(fetchMock.mock.callCount(), 1);
    }
});

test('pinDownloadedVersion: a timeout is final and is not retried', async (t) => {
    const warn = t.mock.method(console, 'warn', () => {});
    let calls = 0;

    t.mock.method(
        globalThis,
        'fetch',
        (_url: string, init: RequestInit) =>
            new Promise((_resolve, reject) => {
                calls += 1;
                init.signal?.addEventListener('abort', () => reject(init.signal?.reason));
            }),
    );

    const outcome = await pinDownloadedVersion(
        { specId: 'spec_a1', contentVersion: 'cv_b2', definition: null },
        { retryDelaysMs: [0, 0], attemptTimeoutMs: 5 },
    );

    assert.equal(outcome, 'failed');
    assert.equal(calls, 1);
    assert.equal(warn.mock.callCount(), 1);
});

test('pinDownloadedVersion: an abort during a retry wait makes no further call', async (t) => {
    const warn = t.mock.method(console, 'warn', () => {});
    const controller = new AbortController();
    let calls = 0;

    t.mock.method(globalThis, 'fetch', async () => {
        calls += 1;
        setImmediate(() => controller.abort());

        return jsonResponse(503, {});
    });

    const outcome = await pinDownloadedVersion(
        { specId: 'spec_a1', contentVersion: 'cv_b2', definition: null },
        { signal: controller.signal, retryDelaysMs: [60_000, 60_000] },
    );

    assert.equal(outcome, 'failed');
    assert.equal(calls, 1);
    assert.equal(warn.mock.callCount(), 0);
});

test('artifactHref prefixes the Datasets API origin onto a root-relative artifact link', () => {
    const url = '/api/datasets/spec_a1/cv_b2/files/sha256:abc';

    assert.equal(artifactHref(url), url);
    assert.equal(artifactHref(url, 'https://apis.example.org'), `https://apis.example.org${url}`);
});
