/**
 * `loader.ts`: one read of the site's copy, cached for a minute under the
 * `cms` tag whether the CMS is on, off or failing. A failed read serves the
 * last copy read, or the copy file's before the first good read, and a
 * refused document keeps its last version.
 *
 * The loader remembers its last good read for the life of the process, so the
 * tests before the first good read come first.
 */
import assert from 'node:assert/strict';
import test, { beforeEach } from 'node:test';

// Before loader.ts, which loads next/cache and server-only.
import '../../test/serverModules.ts';
import { readFileSync } from 'node:fs';

import { nextCache } from '../../test/nextCacheStub.ts';
import {
    documentOf,
    documentsOf,
    queryUrl,
    readDocument,
    siteCopyOf,
    type Copies,
    type DocumentId,
} from '../content.ts';

const { CMS_TAG, cmsConfig, loadSiteCopy } = await import('../loader.ts');

const fileDocuments = documentsOf(
    readFileSync(new URL('fixtures/copy.ndjson', import.meta.url), 'utf8'),
);

const fileCopyOf = <Id extends DocumentId>(id: Id): Copies[Id] => {
    const read = readDocument(id, documentOf(fileDocuments, id));

    assert.ok(read.ok);

    return read.copy;
};

/** The copy the site shows from the copy file alone. */
const FILE_COPY = siteCopyOf({
    homePage: fileCopyOf('homePage'),
    navigation: fileCopyOf('navigation'),
    siteSettings: fileCopyOf('siteSettings'),
});

/** The copy file's documents with the home page's headline set to `lines`. */
const withHeadline = (...lines: unknown[]): unknown[] =>
    fileDocuments.map((document) => {
        const { _id, hero } = document as { _id: string; hero: Record<string, unknown> };

        return _id === 'homePage'
            ? { ...(document as object), hero: { ...hero, lines } }
            : document;
    });

const answer = (result: unknown, status = 200): Response =>
    new Response(JSON.stringify(status === 200 ? { result } : { error: 'refused' }), {
        status,
        headers: { 'content-type': 'application/json' },
    });

const edited = withHeadline('An edited headline');

const periods = (): number[] => [...nextCache.stored.values()].map((entry) => entry.revalidate);

beforeEach(() => {
    nextCache.clear();
    process.env.SANITY_PROJECT_ID = 'abc123';
    process.env.SANITY_DATASET = 'development';
});

test('with no project id the site asks nothing, and the render is cached under the tag', async (t) => {
    delete process.env.SANITY_PROJECT_ID;

    const fetchMock = t.mock.method(globalThis, 'fetch', async () => answer(edited));

    assert.deepEqual(await loadSiteCopy(), FILE_COPY);
    assert.equal(fetchMock.mock.callCount(), 0);
    // The entry gives the page its period, so a server that has the project
    // id renders a page again that a build without it prerendered.
    assert.deepEqual(periods(), [60]);
});

for (const [label, respond] of [
    ['a 503', async () => answer(null, 503)],
    ['a 200 that carries no result', async () => new Response('{}', { status: 200 })],
    ['a 200 that carries no list', async () => new Response('{"result":{}}', { status: 200 })],
    [
        'a failed request',
        async (): Promise<Response> => {
            throw new TypeError('fetch failed');
        },
    ],
] as const) {
    test(`before any good read, ${label} serves the defaults and is cached like a read`, async (t) => {
        t.mock.method(console, 'warn', () => {});

        const refused = t.mock.method(console, 'error', () => {});
        const fetchMock = t.mock.method(globalThis, 'fetch', respond);

        assert.deepEqual(await loadSiteCopy(), FILE_COPY);
        assert.deepEqual(await loadSiteCopy(), FILE_COPY);
        // A failed read refuses no document.
        assert.equal(refused.mock.callCount(), 0);
        // One request per period while Sanity is down, and the page keeps
        // its tag, so a publish after the outage reaches it.
        assert.equal(fetchMock.mock.callCount(), 1);
        assert.deepEqual(periods(), [60]);

        nextCache.revalidateTag(CMS_TAG);
        await loadSiteCopy();
        assert.equal(fetchMock.mock.callCount(), 2);
    });
}

// The timeout fails the test where a read with no signal would hang it.
test(
    'a read Sanity leaves unanswered is given up after three seconds and served as a failure',
    {
        timeout: 5_000,
    },
    async (t) => {
        t.mock.method(console, 'warn', () => {});

        // The loader's timeout, held open until the test lets it run out.
        const timer = new AbortController();
        const timeout = t.mock.method(AbortSignal, 'timeout', () => timer.signal);
        // Answers only by failing when the caller's signal aborts.
        const fetchMock = t.mock.method(
            globalThis,
            'fetch',
            (_url: unknown, init?: RequestInit) =>
                new Promise<Response>((_resolve, reject) => {
                    init?.signal?.addEventListener('abort', () => reject(init.signal?.reason));
                }),
        );
        const copy = loadSiteCopy();

        while (fetchMock.mock.callCount() === 0) {
            await new Promise((resolve) => setImmediate(resolve));
        }

        // Three seconds is what the design gives Sanity before a render goes on.
        assert.deepEqual(
            timeout.mock.calls.map(({ arguments: [ms] }) => ms),
            [3000],
        );
        timer.abort(new DOMException('The operation timed out', 'TimeoutError'));
        assert.deepEqual(await copy, FILE_COPY);
        assert.deepEqual(periods(), [60]);
    },
);

test('a good read is made once, uncached by fetch, and kept a minute under the tag', async (t) => {
    const fetchMock = t.mock.method(globalThis, 'fetch', async () => answer(edited));

    assert.deepEqual((await loadSiteCopy()).home.hero.lines, ['An edited headline']);
    assert.deepEqual((await loadSiteCopy()).home.hero.lines, ['An edited headline']);
    assert.equal(fetchMock.mock.callCount(), 1);

    const [url, init] = fetchMock.mock.calls[0]!.arguments as [string, RequestInit];

    assert.equal(new URL(url).hostname, 'abc123.api.sanity.io');
    assert.equal(init.cache, 'no-store');
    assert.deepEqual(periods(), [60]);

    // A publish expires the tag, and the next read asks Sanity again.
    nextCache.revalidateTag(CMS_TAG);
    await loadSiteCopy();
    assert.equal(fetchMock.mock.callCount(), 2);
});

test('after a good read, a failed one serves the last copy read', async (t) => {
    t.mock.method(console, 'warn', () => {});

    let down = false;

    t.mock.method(globalThis, 'fetch', async () =>
        down ? answer(null, 503) : answer(withHeadline('The last good one')),
    );

    assert.deepEqual((await loadSiteCopy()).home.hero.lines, ['The last good one']);

    down = true;
    nextCache.revalidateTag(CMS_TAG);
    assert.deepEqual((await loadSiteCopy()).home.hero.lines, ['The last good one']);
});

test('a refused document keeps its last version, and the others go live', async (t) => {
    const logged = t.mock.method(console, 'error', () => {});
    let headline: unknown = 'A good headline';

    t.mock.method(globalThis, 'fetch', async () => {
        const documents = withHeadline(headline);
        const settings = documents.find(
            (document) => (document as { _id: string })._id === 'siteSettings',
        );

        (settings as Record<string, unknown>).contactLabel = 'Edited label';

        return answer(documents);
    });

    assert.deepEqual((await loadSiteCopy()).home.hero.lines, ['A good headline']);

    headline = 'x'.repeat(100);
    nextCache.revalidateTag(CMS_TAG);

    const copy = await loadSiteCopy();

    assert.deepEqual(copy.home.hero.lines, ['A good headline']);
    assert.equal(copy.contactLabel, 'Edited label');
    assert.deepEqual(JSON.parse(String(logged.mock.calls.at(-1)?.arguments[0])), {
        severity: 'ERROR',
        message: 'cms_copy_refused',
        document: 'homePage',
        field: 'hero.lines[0]',
        reason: 'too-long',
    });
});

test('a cached read older than two minutes is read again before a render uses it', async (t) => {
    t.mock.timers.enable({ apis: ['Date'] });

    let headline = 'Read first';
    const fetchMock = t.mock.method(globalThis, 'fetch', async () =>
        answer(withHeadline(headline)),
    );

    assert.deepEqual((await loadSiteCopy()).home.hero.lines, ['Read first']);

    // A dynamic page is handed the cached read whatever its age, which the
    // stub does too until the entry is expired.
    headline = 'Read again';
    t.mock.timers.tick(121_000);
    assert.deepEqual((await loadSiteCopy()).home.hero.lines, ['Read again']);
    assert.equal(fetchMock.mock.callCount(), 2);
});

test('renders that find the same old read wait on one read again', async (t) => {
    t.mock.timers.enable({ apis: ['Date'] });

    const fetchMock = t.mock.method(globalThis, 'fetch', async () => answer(edited));

    await loadSiteCopy();
    t.mock.timers.tick(121_000);
    await Promise.all([loadSiteCopy(), loadSiteCopy(), loadSiteCopy()]);
    assert.equal(fetchMock.mock.callCount(), 2);
});

test('a build uses the cached read whatever its age', async (t) => {
    t.mock.timers.enable({ apis: ['Date'] });

    const fetchMock = t.mock.method(globalThis, 'fetch', async () => answer(edited));

    await loadSiteCopy();
    t.mock.timers.tick(121_000);
    process.env.NEXT_PHASE = 'phase-production-build';
    t.after(() => delete process.env.NEXT_PHASE);
    await loadSiteCopy();
    assert.equal(fetchMock.mock.callCount(), 1);
});

test('the CMS is off unless the project id is one Sanity could have issued', () => {
    assert.equal(cmsConfig({}), null);
    assert.equal(cmsConfig({ SANITY_PROJECT_ID: ' ' }), null);
    assert.equal(cmsConfig({ SANITY_PROJECT_ID: 'evil.example/x' }), null);
    assert.equal(cmsConfig({ SANITY_PROJECT_ID: 'abc123', SANITY_DATASET: 'a/b' }), null);
    assert.deepEqual(cmsConfig({ SANITY_PROJECT_ID: 'abc123' }), {
        projectId: 'abc123',
        dataset: 'production',
    });

    const url = new URL(queryUrl({ projectId: 'abc123', dataset: 'development' }, '*[0]{a}'));

    assert.equal(url.hostname, 'abc123.api.sanity.io');
    assert.ok(url.pathname.endsWith('/data/query/development'));
    assert.equal(url.searchParams.get('query'), '*[0]{a}');
    assert.equal(url.searchParams.get('perspective'), 'published');
});
