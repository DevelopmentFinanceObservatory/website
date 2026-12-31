/**
 * /llms.txt, the llms-full files, the twin route and their request log, over
 * the fixture corpus. The preface links only to the twins of pages dfo-docs
 * keeps in every corpus (LINKED_DOCS_HREFS).
 */
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { once } from 'node:events';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

import '../../../test/serverModules.ts';

import { CACHE, problemReply } from '../../../test/contractBodies.ts';
import { SERVICE_TOKEN, setEnv, withMetadata } from '../../../test/siteProof.ts';

process.env.DOCS_CORPUS_DIR = path.join(import.meta.dirname, '../../test/fixtures/corpus');

const { LLMS_PREFACE } = await import('../preface');
const { LINKED_DOCS_HREFS } = await import('../../nav');
const { docsCorpus, docsTwin, openDocsCorpus } = await import('../../source/source');
const { llmsFullAll, llmsFullBuilds, orderedPages } = await import('../build');
const index = await import('@/app/llms.txt/route');
const full = await import('@/app/llms-full.txt/route');
const section = await import('@/app/docs-llms-full/[section]/route');
const twin = await import('@/app/docs-md/[[...slug]]/route');

const CHROME =
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36';

const request = (pathname: string, userAgent = 'ClaudeBot/1.0') =>
    new Request(`http://localhost${pathname}`, { headers: { 'user-agent': userAgent } });

/** The JSON lines `run` writes with console.log. */
const logged = async (run: () => Promise<unknown>): Promise<Record<string, unknown>[]> => {
    const lines: string[] = [];
    const original = console.log;

    console.log = (line: string) => lines.push(line);

    try {
        await run();
    } finally {
        console.log = original;
    }

    return lines.map((line) => JSON.parse(line) as Record<string, unknown>);
};

test('the preface links only to twins of pages every corpus keeps', () => {
    const links = [...LLMS_PREFACE.matchAll(/\]\((\/docs[^)]*)\)/g)].map((match) => match[1] ?? '');

    assert.ok(links.length > 0);

    for (const link of links) {
        assert.ok(link.endsWith('.md'), link);
        assert.ok(LINKED_DOCS_HREFS.includes(link.replace(/\.md$/, '')), link);
    }
});

test('/llms.txt lists every page once with its twin URL after the preface', async () => {
    const response = await index.GET(request('/llms.txt'));
    const body = await response.text();
    const corpus = await docsCorpus();

    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type') ?? '', /^text\/plain\b/);
    assert.ok(body.indexOf(LLMS_PREFACE) !== -1);

    const listed = [...body.matchAll(/^- \[[^\]]+\]\(https:\/\/[^/]+(\/docs[^)]*\.md)\)/gm)].map(
        (match) => match[1],
    );

    assert.deepEqual(
        [...listed].sort(),
        corpus.source
            .getPages()
            .map((page) => `${page.url}.md`)
            .sort(),
    );
});

test('/llms-full.txt joins every twin and a section file joins its own', async () => {
    const corpus = await docsCorpus();
    const everything = await (await full.GET(request('/llms-full.txt'))).text();

    for (const page of corpus.source.getPages()) {
        assert.ok(everything.includes(docsTwin(page).trimEnd()), page.url);
    }

    const response = await section.GET(request('/docs/build/llms-full.txt'), {
        params: Promise.resolve({ section: 'build' }),
    });
    const body = await response.text();

    assert.equal(response.status, 200);
    assert.ok(body.includes('# Embed a chart'));
    assert.ok(!body.includes('# pydeflate'));

    const unknown = await section.GET(request('/docs/nope/llms-full.txt'), {
        params: Promise.resolve({ section: 'nope' }),
    });

    assert.equal(unknown.status, 404);
});

test('each read writes one log line with path, agent class and status', async () => {
    const lines = await logged(async () => {
        await twin.GET(request('/docs/build/embed.md'), {
            params: Promise.resolve({ slug: ['build', 'embed'] }),
        });
        await twin.GET(request('/docs/missing.md', CHROME), {
            params: Promise.resolve({ slug: ['missing'] }),
        });
    });

    assert.deepEqual(
        lines.map(({ path: p, agent, status }) => ({ path: p, agent, status })),
        [
            { path: '/docs/build/embed.md', agent: 'crawler', status: 200 },
            { path: '/docs/missing.md', agent: 'browser', status: 404 },
        ],
    );
});

test('/llms-full.txt is built once per corpus version and API reference state', async (t) => {
    const dir = mkdtempSync(path.join(tmpdir(), 'docs-llms-'));

    t.after(() => rmSync(dir, { recursive: true, force: true }));
    cpSync(process.env.DOCS_CORPUS_DIR!, dir, { recursive: true });

    const info = path.join(dir, 'corpus.json');
    const first = await openDocsCorpus(dir);
    const builds = llmsFullBuilds();
    const text = llmsFullAll(first);

    assert.equal(llmsFullBuilds(), builds + 1);
    assert.equal(llmsFullAll(first), text);
    assert.equal(llmsFullAll(await openDocsCorpus(dir)), text);
    assert.equal(llmsFullBuilds(), builds + 1);

    assert.ok(llmsFullAll(first, null).includes('# API reference'));
    assert.equal(llmsFullBuilds(), builds + 2);

    writeFileSync(
        info,
        JSON.stringify({
            ...JSON.parse(readFileSync(info, 'utf8')),
            version: '20261204T090000Z-aaaaaaa',
        }),
    );
    llmsFullAll(await openDocsCorpus(dir), null);
    assert.equal(llmsFullBuilds(), builds + 3);
});

test('an external package keeps its nav position', async (t) => {
    const dir = mkdtempSync(path.join(tmpdir(), 'docs-llms-'));

    t.after(() => rmSync(dir, { recursive: true, force: true }));
    cpSync(process.env.DOCS_CORPUS_DIR!, dir, { recursive: true });
    writeFileSync(
        path.join(dir, 'tools/meta.json'),
        JSON.stringify({
            title: 'Python packages',
            pages: ['external:[pydeflate](https://jm-rivera.github.io/pydeflate/)', '(oda)'],
        }),
    );

    const tools = orderedPages(await openDocsCorpus(dir))
        .map((page) => page.url)
        .filter((url) => url.startsWith('/docs/tools/'));

    assert.deepEqual(tools, [
        '/docs/tools/pydeflate',
        '/docs/tools/oda-reader',
        '/docs/tools/oda-reader/getting-started',
    ]);
});

test('/llms.txt, /llms-full.txt and the twins list the API reference while the new docs are on', async (t) => {
    // dfo-apis, serving the fixture document at /v2/openapi.json.
    const fixture = readFileSync(
        path.join(import.meta.dirname, '../../test/fixtures/openapi.json'),
        'utf8',
    );
    let reads = 0;
    const apis = createServer((req, res) => {
        reads += 1;
        res.writeHead(req.url === '/v2/openapi.json' ? 200 : 404, {
            'content-type': 'application/json',
            'cache-control': CACHE.short,
        }).end(fixture);
    });

    apis.listen(0, '127.0.0.1');
    await once(apis, 'listening');

    const apiFlag = process.env.DOCS_API_REFERENCE;

    process.env.SEARCH_API_BASE = `http://127.0.0.1:${(apis.address() as AddressInfo).port}`;
    t.after(() => {
        apis.close();
        delete process.env.SEARCH_API_BASE;

        if (apiFlag === undefined) {
            delete process.env.DOCS_API_REFERENCE;
        } else {
            process.env.DOCS_API_REFERENCE = apiFlag;
        }
    });

    const apiEntries = async () =>
        [
            ...(await (await index.GET(request('/llms.txt'))).text()).matchAll(
                /^- \[[^\]]+\]\(https:\/\/[^/]+(\/docs\/reference\/api\/[^)]*\.md)\): `([A-Z]+) ([^`]+)`$/gm,
            ),
        ].map((match) => `${match[2]} ${match[3]} ${match[1]}`);
    const operationTwin = (slug: string[]) =>
        twin.GET(request(`/docs/${slug.join('/')}.md`), { params: Promise.resolve({ slug }) });
    const slug = ['reference', 'api', 'datasets', 'get-dataset'];
    const fullText = async () => (await full.GET(request('/llms-full.txt'))).text();

    // Not served, and the API's document never read, while DOCS_API_REFERENCE
    // is not `on`.
    process.env.DOCS_API_REFERENCE = 'off';
    assert.deepEqual(await apiEntries(), []);
    assert.doesNotMatch(await fullText(), /^# API reference$/m);
    assert.equal((await operationTwin(slug)).status, 404);

    assert.equal(reads, 0);
    process.env.DOCS_API_REFERENCE = 'on';

    // dfo-apis unreachable, with no reference built: the twins answer 503
    // and the llms files say the reference is unavailable.
    const closed = createServer();

    closed.listen(0, '127.0.0.1');
    await once(closed, 'listening');

    const apisBase = process.env.SEARCH_API_BASE;

    process.env.SEARCH_API_BASE = `http://127.0.0.1:${(closed.address() as AddressInfo).port}`;
    closed.close();

    for (const unavailable of [
        await operationTwin(slug),
        await operationTwin(['reference', 'api']),
    ]) {
        assert.equal(unavailable.status, 503);
        assert.equal(unavailable.headers.get('retry-after'), '60');
    }

    assert.match(
        (await (await index.GET(request('/llms.txt'))).text()).split('## API reference')[1] ?? '',
        /unavailable/,
    );
    assert.match((await fullText()).split(/^# API reference$/m)[1] ?? '', /unavailable/);

    // dfo-apis back: the next read after the back-off builds the reference.
    const held = (globalThis as Record<symbol, { failedAt: number } | undefined>)[
        Symbol.for('dfo.docs.apiReference')
    ];

    assert.ok(held);
    held.failedAt = 0;
    process.env.SEARCH_API_BASE = apisBase;
    assert.deepEqual((await apiEntries()).sort(), [
        'DELETE /v2/datasets/{id} /docs/reference/api/datasets/delete-dataset.md',
        'GET /v/{cv} /docs/reference/api/versions/get-citation.md',
        'GET /v2/datasets/{id} /docs/reference/api/datasets/get-dataset.md',
        'GET /v2/datasets/{id}/versions /docs/reference/api/versions/list-versions.md',
        'POST /v2/search/resolve /docs/reference/api/answers/resolve-question.md',
    ]);

    const fullApi = (await fullText()).split(/^# API reference$/m)[1] ?? '';

    assert.match(
        fullApi,
        /^## Get definition\n\n`GET \/v2\/datasets\/\{id\}`\n\nParameters and schemas: https:\/\/[^/]+\/docs\/reference\/api\/datasets\/get-dataset\.md$/m,
    );
    assert.equal((await operationTwin(['reference', 'api', 'datasets', 'no-such'])).status, 404);
    assert.match(await (await operationTwin(['reference', 'api'])).text(), /^# API reference\n/);

    const moved = await operationTwin(['reference', 'api', 'datasets', 'get-definition']);

    assert.equal(moved.status, 308);
    assert.equal(moved.headers.get('location'), '/docs/reference/api/datasets/get-dataset.md');

    const response = await operationTwin(slug);

    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type') ?? '', /^text\/markdown\b/);
    assert.match(await response.text(), /^# Get definition\n\n`GET \/v2\/datasets\/\{id\}`/);
});

test('at the public address the read of the API document proves the site', async (t) => {
    setEnv(t, {
        SEARCH_API_BASE: 'https://apis.test',
        DOCS_API_REFERENCE: 'on',
        K_SERVICE: 'website',
        APIS_PUBLIC_ADDRESS: 'true',
    });
    t.mock.method(console, 'warn', () => {});
    delete (globalThis as Record<symbol, unknown>)[Symbol.for('dfo.docs.apiReference')];

    // A copy of the module that holds no reference yet.
    const { apiReference } = (await import(
        // @ts-expect-error -- the query makes Node load the module afresh, and names no file
        '../../reference/served.ts?unread'
    )) as typeof import('../../reference/served');
    const proofs: (string | null)[] = [];

    t.mock.method(
        globalThis,
        'fetch',
        withMetadata(async (_url: string, init?: RequestInit) => {
            proofs.push(new Headers(init?.headers).get('x-dfo-service-token'));

            return problemReply(503, 'service_unavailable');
        }),
    );
    await apiReference();

    assert.deepEqual(proofs, [SERVICE_TOKEN]);
});
