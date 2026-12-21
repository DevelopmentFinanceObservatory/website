/**
 * `copy.ts`: the copy held in memory, read from Sanity beside a request at
 * most once per interval, document by document.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import test from 'node:test';

import { DOCUMENT_IDS, documentsOf } from '../content.ts';
import {
    type CmsCopyOptions,
    createCmsCopy,
    getOutsideNext,
    MAX_ANSWER_BYTES,
    READ_INTERVAL_MS,
    READ_TIMEOUT_MS,
} from '../copy.ts';
import { copyStatus, createCmsCopyHandler } from '../copyStatus.ts';

const FILE = documentsOf(readFileSync(new URL('fixtures/copy.ndjson', import.meta.url), 'utf8'));

const SANITY = { projectId: 'abc123', dataset: 'development' };

type Doc = Record<string, unknown> & { _id: string };

/** The copy file's documents at revision `rev`, with the home page's
 *  headline set to `lines`. */
const published = (rev: string, ...lines: unknown[]): Doc[] =>
    (FILE as Doc[]).map((document) =>
        document._id === 'homePage'
            ? { ...document, _rev: rev, hero: { ...(document.hero as object), lines } }
            : { ...document, _rev: `${document._id}-1` },
    );

const answer = (result: unknown, status = 200): Response =>
    new Response(JSON.stringify(status === 200 ? { result } : { error: 'refused' }), { status });

/** A copy on a clock the test moves, answering with whatever `respond`
 *  returns, and logging into `lines`. */
const setup = (respond: () => Promise<Response>, options: Partial<CmsCopyOptions> = {}) => {
    let clock = 1_000_000;
    const lines: Record<string, unknown>[] = [];
    const calls: { url: string; init: RequestInit }[] = [];
    const copy = createCmsCopy({
        documents: FILE,
        startedFrom: 'file',
        sanity: SANITY,
        now: () => clock,
        fetch: (url, init) => {
            calls.push({ url, init });

            return respond();
        },
        log: (line) => lines.push(line),
        ...options,
    });

    return {
        copy,
        lines,
        calls,
        tick: (ms: number) => {
            clock += ms;
        },
        headline: () => copy.current().homePage.hero.lines,
    };
};

test('the copy starts from the documents it is given, and a refused one stops it', () => {
    const { copy } = setup(async () => answer([]), { sanity: null });

    assert.deepEqual(copy.current().homePage.hero.lines, [
        'Development Finance',
        'Data. Simplified.',
    ]);
    assert.throws(
        () =>
            createCmsCopy({
                documents: published('r1', 'x'.repeat(100)),
                startedFrom: 'file',
                sanity: null,
            }),
        (error: Error) => {
            assert.deepEqual(error.cause, {
                document: 'homePage',
                field: 'hero.lines[0]',
                reason: 'too-long',
            });

            return true;
        },
    );
});

test('with no project the copy asks nothing', async () => {
    const { copy, calls, tick } = setup(async () => answer(published('r2', 'Edited')), {
        sanity: null,
    });

    copy.current();
    tick(READ_INTERVAL_MS * 3);
    copy.current();
    await copy.read();
    assert.equal(calls.length, 0);
});

test('the first request starts one read beside it, and requests meanwhile share it', async () => {
    const { copy, calls, headline, lines } = setup(async () => answer(published('r2', 'Edited')));

    // The request is answered from the copy as it stands.
    assert.deepEqual(headline(), ['Development Finance', 'Data. Simplified.']);
    headline();
    headline();
    await copy.read();

    assert.equal(calls.length, 1);
    assert.deepEqual(headline(), ['Edited']);
    assert.equal(new URL(calls[0]!.url).hostname, 'abc123.api.sanity.io');
    // Every document's revision is new to a copy that started from the file.
    assert.deepEqual(
        lines.map(({ message, documents }) => [message, documents]),
        [
            [
                'cms_copy_loaded',
                [
                    'homePage',
                    'aboutPage',
                    'aiPolicyPage',
                    'publicationsPage',
                    'studioPage',
                    'dataPage',
                    'sourcesPage',
                    'roadmapPage',
                    'libraryPage',
                    'navigation',
                    'siteSettings',
                    'publication-great-reversal',
                    'publication-priced-out',
                ],
            ],
        ],
    );
});

test('a request inside the interval reads nothing, and the first one after it reads again', async () => {
    let rev = 'r2';
    const { copy, calls, tick, headline, lines } = setup(async () =>
        answer(published(rev, `Headline ${rev}`)),
    );

    await copy.read();
    rev = 'r3';
    tick(READ_INTERVAL_MS - 1);
    headline();
    assert.equal(calls.length, 1);

    tick(1);
    headline();
    await copy.read();
    assert.equal(calls.length, 2);
    assert.deepEqual(headline(), ['Headline r3']);
    // Only the document whose revision changed is logged.
    assert.deepEqual(lines.at(-1)?.documents, ['homePage']);
});

test('a refused document keeps its last version, the others go live, and each read logs it again', async () => {
    let documents = published('r2', 'A good headline');
    const { copy, tick, headline, lines } = setup(async () => answer(documents));

    await copy.read();

    documents = published('r3', 'x'.repeat(100)).map((document) =>
        document._id === 'siteSettings'
            ? { ...document, _rev: 'settings-2', contactLabel: 'Edited label' }
            : document,
    );

    for (let read = 0; read < 2; read += 1) {
        tick(READ_INTERVAL_MS);
        await copy.read();
    }

    assert.deepEqual(headline(), ['A good headline']);
    assert.equal(copy.current().siteSettings.contactLabel, 'Edited label');

    const refusals = lines.filter(({ message }) => message === 'cms_copy_refused');

    assert.equal(refusals.length, 2);
    assert.equal(refusals[1]?.live_rev, 'r2');
    // The first read loaded every document and the next one the edited
    // settings. The last read found no new revision and logs no load.
    assert.deepEqual(
        lines.map(({ message, documents }) => [message, documents]),
        [
            [
                'cms_copy_loaded',
                [
                    'homePage',
                    'aboutPage',
                    'aiPolicyPage',
                    'publicationsPage',
                    'studioPage',
                    'dataPage',
                    'sourcesPage',
                    'roadmapPage',
                    'libraryPage',
                    'navigation',
                    'siteSettings',
                    'publication-great-reversal',
                    'publication-priced-out',
                ],
            ],
            ['cms_copy_refused', undefined],
            ['cms_copy_loaded', ['siteSettings']],
            ['cms_copy_refused', undefined],
        ],
    );
    assert.deepEqual(refusals[0], {
        severity: 'ERROR',
        message: 'cms_copy_refused',
        document: 'homePage',
        rev: 'r3',
        live_rev: 'r2',
        field: 'hero.lines[0]',
        reason: 'too-long',
    });
});

test('a document missing from the answer keeps its last version and is logged as refused', async () => {
    // The publications go too, and a build needs one, so they stay.
    const { copy, headline, lines } = setup(async () =>
        answer(
            published('r2', 'Edited').filter(
                ({ _id, _type }) => _id !== 'homePage' && _type !== 'publication',
            ),
        ),
    );

    await copy.read();
    assert.deepEqual(headline(), ['Development Finance', 'Data. Simplified.']);
    assert.equal(copy.current().publication.length, 2);
    assert.deepEqual(
        lines
            .filter(({ message }) => message === 'cms_copy_refused')
            .map(({ document, field }) => [document, field]),
        [
            ['homePage', 'document'],
            ['publication', 'document'],
        ],
    );
});

test('a failed read after a good one keeps the copy the good one read', async () => {
    let fail = false;
    const { copy, tick, headline } = setup(async () => {
        if (fail) {
            throw new TypeError('fetch failed');
        }

        return answer(published('r2', 'Edited'));
    });

    await copy.read();
    fail = true;
    tick(READ_INTERVAL_MS);
    await copy.read();
    assert.deepEqual(headline(), ['Edited']);
});

for (const [label, respond] of [
    ['a 503', async () => answer(null, 503)],
    ['a 200 that carries no list', async () => new Response('{"result":{}}', { status: 200 })],
    // A private dataset's answer to an anonymous read.
    ["a 200 with none of the site's documents", async () => answer([])],
    [
        'a failed request',
        async (): Promise<Response> => {
            throw new TypeError('fetch failed');
        },
    ],
] as const) {
    test(`${label} keeps the copy, is logged, and waits the interval`, async () => {
        const { copy, calls, tick, headline, lines } = setup(respond);

        headline();
        await copy.read();
        assert.deepEqual(headline(), ['Development Finance', 'Data. Simplified.']);
        assert.equal(copy.current().publication.length, 2);
        assert.deepEqual(
            lines.map(({ message }) => message),
            ['cms_copy_read_failed'],
        );

        // headline() above ran inside the interval and started nothing.
        assert.equal(calls.length, 1);
        tick(READ_INTERVAL_MS);
        headline();
        await copy.read();
        assert.equal(calls.length, 2);
    });
}

test(
    'a read Sanity leaves unanswered is given up after the timeout',
    { timeout: 5_000 },
    async (t) => {
        const timer = new AbortController();
        const timeout = t.mock.method(AbortSignal, 'timeout', () => timer.signal);
        const { copy, lines } = setup(async () => answer([]), {
            fetch: (_url, init) =>
                new Promise<Response>((_resolve, reject) => {
                    init.signal?.addEventListener('abort', () => reject(init.signal?.reason));
                }),
        });
        const read = copy.read();

        assert.deepEqual(
            timeout.mock.calls.map(({ arguments: [ms] }) => ms),
            [READ_TIMEOUT_MS],
        );
        timer.abort(new DOMException('The operation timed out', 'TimeoutError'));
        await read;
        assert.deepEqual(lines.at(-1)?.message, 'cms_copy_read_failed');
        assert.deepEqual(lines.at(-1)?.reason, 'The operation timed out');
    },
);

test('a read takes the timeout it is given', async (t) => {
    const timeout = t.mock.method(AbortSignal, 'timeout', () => new AbortController().signal);
    const { copy } = setup(async () => answer([]));

    await copy.read(8_000);
    assert.deepEqual(
        timeout.mock.calls.map(({ arguments: [ms] }) => ms),
        [8000],
    );
});

test('getOutsideNext answers with the status and body, and gives up when its signal aborts or the body is too large', async (t) => {
    const server = createServer((req, res) => {
        if (req.url === '/hang') {
            res.writeHead(200);
            res.write('{"result":');

            return;
        }

        if (req.url === '/large') {
            res.writeHead(200);
            res.end('x'.repeat(MAX_ANSWER_BYTES + 1));

            return;
        }

        res.writeHead(503);
        res.end('{"error":"down"}');
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    t.after(() => server.close());
    server.unref();

    const { port } = server.address() as { port: number };
    const res = await getOutsideNext(`http://127.0.0.1:${port}/`, {});

    assert.equal(res.status, 503);
    assert.deepEqual(await res.json(), { error: 'down' });

    const timer = new AbortController();
    const read = getOutsideNext(`http://127.0.0.1:${port}/hang`, { signal: timer.signal });

    setTimeout(() => timer.abort(new Error('timed out')), 50);
    await assert.rejects(read);
    await assert.rejects(getOutsideNext(`http://127.0.0.1:${port}/large`, {}));
    server.closeAllConnections();
});

/** GET /api/cms/copy over `copy`: its status code, cache header, and body. */
const probe = async (copy: ReturnType<typeof setup>['copy']) => {
    const response = await createCmsCopyHandler(() => copyStatus(copy))();

    return {
        status: response.status,
        cache: response.headers.get('cache-control'),
        body: (await response.json()) as Record<string, unknown>,
    };
};

test('the status reports the starting copy, then each read of Sanity and its age', async () => {
    let fail = false;
    const { copy, calls, tick } = setup(async () => {
        if (fail) {
            throw new TypeError('fetch failed');
        }

        return answer(published('r2', 'Edited'));
    });

    assert.deepEqual(copy.status(), {
        source: 'file',
        read_at: null,
        age_seconds: null,
        last_read: null,
        refused: [],
    });

    // A probe runs the read that is due and answers after it.
    assert.deepEqual(await probe(copy), {
        status: 200,
        cache: 'no-store',
        body: {
            source: 'sanity',
            read_at: new Date(1_000_000).toISOString(),
            age_seconds: 0,
            last_read: 'ok',
            refused: [],
        },
    });

    // A probe inside the interval reads nothing.
    tick(READ_INTERVAL_MS - 1);
    assert.equal((await probe(copy)).body.age_seconds, 59);
    assert.equal(calls.length, 1);

    fail = true;
    tick(1);
    assert.deepEqual(await probe(copy), {
        status: 503,
        cache: 'no-store',
        body: {
            source: 'sanity',
            read_at: new Date(1_000_000).toISOString(),
            age_seconds: 60,
            last_read: 'failed',
            refused: [],
        },
    });
    assert.equal(calls.length, 2);
});

test('the status lists the documents the last read refused, until one passes', async () => {
    let documents = published('r2', 'x'.repeat(100));
    const { copy, tick } = setup(async () => answer(documents));

    assert.deepEqual(await probe(copy), {
        status: 503,
        cache: 'no-store',
        body: {
            source: 'sanity',
            read_at: new Date(1_000_000).toISOString(),
            age_seconds: 0,
            last_read: 'ok',
            refused: ['homePage'],
        },
    });

    documents = published('r3', 'Fixed');
    tick(READ_INTERVAL_MS);
    assert.deepEqual((await probe(copy)).body.refused, []);
    assert.equal((await probe(copy)).status, 200);
});

test('with no project the status reports the starting copy and answers 200', async () => {
    const { copy, calls, tick } = setup(async () => answer([]), {
        startedFrom: 'snapshot',
        sanity: null,
    });

    tick(READ_INTERVAL_MS);
    assert.deepEqual(await probe(copy), {
        status: 200,
        cache: 'no-store',
        body: {
            source: 'snapshot',
            read_at: null,
            age_seconds: null,
            last_read: null,
            refused: [],
        },
    });
    assert.equal(calls.length, 0);
});

test('a read that puts no document live leaves the source as the copy started', async () => {
    const { copy } = setup(async () =>
        answer((FILE as Doc[]).map(({ _id, _type }) => ({ _id, _type, _rev: 'r2' }))),
    );
    const { status, body } = await probe(copy);

    assert.equal(status, 503);
    assert.equal(body.source, 'file');
    assert.deepEqual(body.refused, [
        ...DOCUMENT_IDS,
        'publication-great-reversal',
        'publication-priced-out',
    ]);
});

test('a read that puts one document live reports Sanity, whatever else it refuses', async () => {
    const { copy } = setup(async () =>
        answer(published('r2', 'Edited').filter(({ _id }) => _id === 'homePage')),
    );
    const { body } = await probe(copy);

    assert.equal(body.source, 'sanity');
    assert.deepEqual(body.refused, [...DOCUMENT_IDS.slice(1), 'publication']);
    assert.deepEqual(copy.current().homePage.hero.lines, ['Edited']);
});

/** A publication's document at revision `rev`, titled by its id. */
const publication = (id: string, rev: string, fields: Record<string, unknown> = {}): Doc => ({
    ...(FILE as Doc[]).find(({ _type }) => _type === 'publication'),
    _id: id,
    _rev: rev,
    title: id,
    ...fields,
});

/** The copy file's pages at revision `rev`, without its publications. */
const pages = (rev: string): Doc[] =>
    published(rev, 'Headline').filter(({ _type }) => _type !== 'publication');

test('the publications come and go with the answer, each refused on its own', async () => {
    let documents: Doc[] = [...pages('r1'), publication('a', 'a1'), publication('b', 'b1')];
    const { copy, tick, lines } = setup(async () => answer(documents));
    const publications = () =>
        copy
            .current()
            .publication.map(({ key, title }) => `${key}:${title}`)
            .sort();

    await copy.read();
    assert.deepEqual(publications(), ['a:a', 'b:b']);

    // `a` is refused and keeps its last version, the new `c` is refused and
    // stays off, and `b`, deleted, leaves.
    documents = [
        ...pages('r1'),
        publication('a', 'a2', { title: 'A edited', href: 'http://data.one.org/' }),
        publication('c', 'c1', { order: undefined }),
    ];
    tick(READ_INTERVAL_MS);
    await copy.read();

    assert.deepEqual(publications(), ['a:a']);
    assert.deepEqual(copy.status().refused, ['a', 'c']);
    assert.deepEqual(
        lines
            .filter(({ message }) => message === 'cms_copy_refused')
            .map(({ document, live_rev }) => [document, live_rev]),
        [
            ['a', 'a1'],
            ['c', null],
        ],
    );
    assert.deepEqual(
        lines.filter(({ message }) => message === 'cms_copy_loaded').at(-1)?.documents,
        ['b'],
    );

    documents = [...pages('r1'), publication('a', 'a3', { title: 'A fixed' })];
    tick(READ_INTERVAL_MS);
    await copy.read();
    assert.deepEqual(publications(), ['a:A fixed']);
    assert.deepEqual(copy.status().refused, []);
});

test('the copy starts with the publications it is given, and a refused one stops it', () => {
    const start = (documents: unknown[]) =>
        createCmsCopy({ documents, startedFrom: 'file', sanity: null });

    assert.deepEqual(
        start([...FILE, publication('a', 'a1')])
            .current()
            .publication.map(({ key }) => key)
            .sort(),
        ['a', 'publication-great-reversal', 'publication-priced-out'],
    );
    assert.throws(
        () => start([...FILE, publication('a', 'a1', { href: undefined })]),
        (error: Error) => {
            assert.deepEqual(error.cause, { document: 'a', field: 'href', reason: 'missing' });

            return true;
        },
    );
});
