import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { join } from 'node:path';
import test, { after, before } from 'node:test';

import { build } from 'esbuild';
import { chromium, type Browser, type Route } from 'playwright-core';

import { encodePermalinkState, type PermalinkEdit } from '../../src/lib/search/permalink.ts';
import { searchShareOf } from '../../src/lib/search/searchSharePayload.ts';
import { placeCatalogueKenyaBody } from '../../src/lib/search/test/fixtures/catalogue-bodies.ts';
import { artifact, definition } from '../../src/lib/search/test/fixtures/dataset-documents.ts';
import { declinedOutOfScope } from '../../src/lib/search/test/fixtures/declined-out-of-scope.ts';
import { definiteSingle } from '../../src/lib/search/test/fixtures/definite-single.ts';
import { definite, resolution } from '../../src/lib/search/test/fixtures/resolution.ts';
import {
    answerTranscript,
    generatedAnswer,
    streamFixtures,
} from '../../src/lib/search/v2/test/fixtures/streams.ts';
import { versionFacts } from '../../src/lib/test/contractBodies.ts';

const ROOT = join(import.meta.dirname, '../..');
const ORIGIN = 'https://legacy-link.test';
const RESOLVE = '/api/legacy-search/search/resolve';
const FIRST_SHARD = /^(?:1\/\d+)?$/.test(process.env.STUDIO_REPLAY_SHARD ?? '');
const replay = { skip: !FIRST_SHARD && 'the first shard runs it' };
const reading = definite(resolution(definiteSingle).parts[0]);
const spec = reading.spec.spec_id;
const frame = `/api/legacy-search/datasets/${spec}/cv_a1`;
const share = 'OldS1234';
const query = 'Population of Kenya in 2020';
const recorded = definiteSingle as Record<string, unknown> & { parts: Record<string, unknown>[] };
const searchAnswer = {
    ...recorded,
    parts: recorded.parts.map((part) => ({
        ...part,
        entry: {
            entry_kind: 'identity',
            variable_text: part.variable_text,
            identity: reading.spec.identity,
        },
    })),
};
const storedRows = {
    series: [
        {
            stat_var: { ref: 'Count_Person', label: 'Stored population' },
            entities: [],
            points: [{ date: '2021', value: 31415 }],
            total_obs: 1,
        },
    ],
    total_obs: 1,
    truncated: false,
};

let browser: Browser;
let script: string;

before(async () => {
    if (!FIRST_SHARD) return;

    const result = await build({
        absWorkingDir: ROOT,
        stdin: {
            contents: `
                import { createRoot } from 'react-dom/client';
                import DataSearch from '@/components/organisms/DataSearch/v1/DataSearch';
                import LegacySearchLink from '@/components/organisms/DataSearch/LegacySearchLink';
                import DataSearchV2 from '@/components/organisms/DataSearch/DataSearchV2';
                const root = document.querySelector('main');
                createRoot(root).render(root.dataset.reader === 'v2'
                    ? <DataSearchV2 catalogue={null} guest={false} studioRouting={false} studioSeed={false} startNewOnServer={root.hasAttribute('data-search-rollback')} />
                    : root.dataset.reader === 'v1'
                      ? <DataSearch catalogue={null} guest={false} studioRouting={false} versions={!root.hasAttribute('data-versions-rollback')} />
                      : <LegacySearchLink link={location.search.slice(1)} />);
`,
            resolveDir: ROOT,
            loader: 'tsx',
        },
        bundle: true,
        write: false,
        platform: 'browser',
        jsx: 'automatic',
        define: {
            'process.env': '{}',
            'process.env.NODE_ENV': '"production"',
            'process.env.NEXT_PUBLIC_SEARCH_API_BASE': '""',
        },
        alias: { '@': './src' },
        plugins: [
            {
                name: 'browser-shell',
                setup(build) {
                    // The viewer, its React state, and its API clients run unchanged.
                    build.onResolve(
                        { filter: /^(?:next\/(?:navigation|link)|node:crypto)$|\.(?:scss|svg)$/ },
                        ({ path }) => ({ path, namespace: 'browser-shell' }),
                    );
                    build.onLoad({ filter: /.*/, namespace: 'browser-shell' }, ({ path }) => ({
                        contents:
                            path === 'next/navigation'
                                ? 'const params = new URLSearchParams(location.search); export const useSearchParams = () => params; export const useRouter = () => ({ push: (href) => location.assign(href) });'
                                : path === 'next/link'
                                  ? `import {createElement} from 'react'; export default function Link({prefetch, ...props}) { return createElement('a', props); }`
                                  : path === 'node:crypto'
                                    ? 'export const createHash = () => { throw new Error("Server hash reached the browser"); };'
                                    : path.endsWith('.scss')
                                      ? 'export default {}'
                                      : 'export default () => null;',
                        resolveDir: ROOT,
                    }));
                },
            },
        ],
    });
    script = result.outputFiles[0]!.text;
    browser = await chromium.launch({ headless: true });
});

after(async () => browser?.close());

const stream = (route: Route, response: unknown = searchAnswer) =>
    route.fulfill({
        contentType: 'text/event-stream',
        body:
            `event: response\ndata: ${JSON.stringify({ kind: 'response', response })}\n\n` +
            'event: done\ndata: {"kind":"done","warnings":[]}\n\n',
    });

type Handler = (route: Route) => Promise<void>;

const view = async (
    t: test.TestContext,
    params: URLSearchParams,
    handlers: Record<string, Handler>,
    {
        fileUrl,
        native = false,
        editor = false,
        searchRollback = false,
        versionsRollback = false,
    }: {
        fileUrl?: string;
        native?: boolean;
        editor?: boolean;
        searchRollback?: boolean;
        versionsRollback?: boolean;
    } = {},
) => {
    const page = await browser.newPage();
    page.setDefaultTimeout(5000);
    const errors: string[] = [];
    const calls: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.route('**/*', async (route) => {
        if (route.request().url() === fileUrl) return route.continue();

        const { origin, pathname } = new URL(route.request().url());
        if (origin === ORIGIN && pathname === '/data') {
            return route.fulfill({
                contentType: 'text/html',
                body: native
                    ? `<!doctype html><main data-reader="v2"${searchRollback ? ' data-search-rollback' : ''}></main>`
                    : editor
                      ? `<!doctype html><main data-reader="v1"${versionsRollback ? ' data-versions-rollback' : ''}></main>`
                      : '<!doctype html><main></main>',
            });
        }
        if (origin === ORIGIN && pathname === '/api/events') return route.fulfill({ status: 204 });
        if (
            native &&
            /^\/api\/(?:v1\/|legacy-search\/|datasets(?:\/|$)|search(?:\/|$))/.test(pathname)
        ) {
            errors.push(`Unexpected v1 request ${route.request().url()}`);
            return route.abort();
        }
        if (origin === ORIGIN && pathname in handlers) {
            calls.push(`${route.request().method()} ${pathname}`);
            return handlers[pathname]!(route);
        }
        errors.push(`Unexpected request ${route.request().url()}`);
        return route.abort();
    });
    t.after(async () => {
        if (errors.length) t.diagnostic(errors.join('\n'));
        await page.close();
    });
    await page.goto(`${ORIGIN}/data?${params}`);
    await page.addScriptTag({ content: script });
    return { page, calls, errors };
};

test(
    'an old spec link displays stored StatVar rows and its version download',
    replay,
    async (t) => {
        const { page, calls, errors } = await view(t, new URLSearchParams({ spec, v: 'cv_a1' }), {
            [frame]: (route) =>
                route.fulfill({
                    json: {
                        content_version: 'cv_a1',
                        definition: definition(
                            { identity_version: 'spec1', shape: { kind: 'stat_var' } },
                            spec,
                        ),
                        artifacts: [artifact({ rendering: { format: 'csv' } })],
                    },
                }),
            [`${frame}/observations`]: (route) => route.fulfill({ json: storedRows }),
        });
        await page.getByRole('heading', { name: 'Stored population' }).waitFor();
        await page.getByText('31,415', { exact: true }).waitFor();
        assert.equal(
            await page.getByRole('link', { name: 'Download CSV' }).getAttribute('href'),
            `/api/version-download/${spec}/cv_a1`,
        );
        assert.deepEqual(calls, [`GET ${frame}`, `GET ${frame}/observations`]);
        assert.deepEqual(errors, []);
    },
);

test('an old edited link replays its saved edit in the viewer', replay, async (t) => {
    const entry: PermalinkEdit['entry'] = {
        entry_kind: 'parsed',
        part: { variable_text: 'population', entities: [{ text: 'France' }] },
    };
    const encoded = await encodePermalinkState({
        query,
        edits: [{ part: 0, variableText: 'population', entry }],
    });
    const posts: Record<string, unknown>[] = [];
    const { page, calls, errors } = await view(t, new URLSearchParams({ s: encoded, q: query }), {
        [RESOLVE]: (route) => {
            const { input } = route.request().postDataJSON();
            posts.push(input);
            if (input.kind === 'dataset_resubmit') {
                return stream(route, {
                    ...searchAnswer,
                    sentence_plan: [
                        { kind: 'text', segment: 'heading', text: 'Population of France' },
                    ],
                });
            }
            return stream(route);
        },
    });
    await page.getByRole('heading', { name: 'Population of France' }).waitFor();
    assert.deepEqual(
        posts.map(({ kind }) => kind),
        ['raw_text', 'dataset_resubmit'],
    );
    assert.deepEqual(posts[1]?.entries, [entry]);
    assert.deepEqual(calls, [`POST ${RESOLVE}`, `POST ${RESOLVE}`]);
    assert.deepEqual(errors, []);
});

const snapshotShare =
    (contentVersion: string | null, withdrawnParts?: number[]): Handler =>
    (route) =>
        route.fulfill({
            json: {
                id: share,
                query,
                mode: 'snapshot',
                createdAt: '2026-10-01',
                withdrawnParts,
                refs: [
                    {
                        partIndex: 0,
                        variableText: 'population',
                        specId: spec,
                        identity: reading.spec.identity,
                        contentVersion,
                        operations: [],
                        entityGroups: null,
                        assumptions: null,
                    },
                ],
            },
        });

test('an old edited link shows the reason Search declined its question', replay, async (t) => {
    const question = "What's the temperature in Guatemala City right now?";
    const encoded = await encodePermalinkState({
        query: question,
        edits: [
            {
                part: 0,
                variableText: 'temperature',
                entry: { entry_kind: 'parsed', part: { variable_text: 'temperature' } },
            },
        ],
    });
    const { page, calls, errors } = await view(
        t,
        new URLSearchParams({ s: encoded, q: question }),
        { [RESOLVE]: (route) => stream(route, declinedOutOfScope) },
    );
    await page.getByText('That’s outside what DFO covers.', { exact: true }).waitFor();
    await page.getByRole('heading', { name: question }).waitFor();
    assert.deepEqual(calls, [`POST ${RESOLVE}`]);
    assert.deepEqual(errors, []);
});

test(
    'a historical snapshot share renders frozen rows and keeps its stable download',
    replay,
    async (t) => {
        const { page, calls, errors } = await view(t, new URLSearchParams({ share }), {
            [`/api/share/${share}`]: snapshotShare('cv_a1'),
            [RESOLVE]: stream,
            [`${frame}/observations`]: (route) => route.fulfill({ json: storedRows }),
        });
        await page.getByText('31,415', { exact: true }).waitFor();
        assert.equal(
            await page.getByRole('link', { name: 'Download data' }).getAttribute('href'),
            `/s/${share}/download`,
        );
        assert.deepEqual(
            calls.toSorted(),
            [`GET /api/share/${share}`, `GET ${frame}/observations`, `POST ${RESOLVE}`].toSorted(),
        );
        assert.deepEqual(errors, []);
    },
);

test(
    'a historical snapshot part without a version offers the live dataset download',
    replay,
    async (t) => {
        const dataset = `/v2/datasets/${spec}`;
        const version = `cv_${'a1'.repeat(16)}`;
        const file = '/population.csv';
        const csv = 'year,population\n2021,31415\n';
        const fileRequests: string[] = [];
        const storage = createServer((request, response) => {
            fileRequests.push(`${request.method} ${request.url}`);
            if (request.method !== 'GET' || request.url !== file) {
                response.writeHead(404).end();
                return;
            }

            response
                .writeHead(200, {
                    'Content-Disposition': 'attachment; filename="population.csv"',
                    'Content-Type': 'text/csv',
                })
                .end(csv);
        });
        const listening = once(storage, 'listening');
        storage.listen(0, '127.0.0.1');
        await listening;
        t.after(() => storage.close());
        const address = storage.address();
        assert.ok(address && typeof address === 'object');
        const fileUrl = `http://127.0.0.1:${address.port}${file}`;

        const { page, calls, errors } = await view(
            t,
            new URLSearchParams({ share }),
            {
                [`/api/share/${share}`]: snapshotShare(null),
                [RESOLVE]: (route) =>
                    stream(route, {
                        ...searchAnswer,
                        parts: searchAnswer.parts.map((part) => ({
                            ...part,
                            spec: { ...reading.spec, observations: storedRows },
                        })),
                    }),
                [`${dataset}/versions`]: (route) =>
                    route.fulfill({
                        json: versionFacts({
                            id: version,
                            dataset: spec,
                            files: {
                                csv: {
                                    href: fileUrl,
                                    bytes: Buffer.byteLength(csv),
                                    sha256: 'bc'.repeat(32),
                                    state: 'stored',
                                },
                            },
                        }),
                    }),
            },
            { fileUrl },
        );
        await page.getByText('31,415', { exact: true }).waitFor();
        await page.getByText(/These figures are live data/).waitFor();
        await page.evaluate(() => {
            localStorage.setItem(
                'dfo-download-choices',
                JSON.stringify({ format: 'csv', bundle: false }),
            );
            dispatchEvent(new StorageEvent('storage'));
        });
        const download = page.getByRole('button', { name: 'Download CSV', exact: true });
        await download.waitFor();
        assert.equal(await page.locator(`a[href^="/s/${share}/download"]`).count(), 0);
        const [downloaded] = await Promise.all([page.waitForEvent('download'), download.click()]);
        assert.equal(downloaded.url(), fileUrl);
        assert.equal(await readFile(await downloaded.path(), 'utf8'), csv);
        assert.deepEqual(fileRequests, [`GET ${file}`]);
        assert.deepEqual(calls, [
            `GET /api/share/${share}`,
            `POST ${RESOLVE}`,
            `POST ${dataset}/versions`,
        ]);
        assert.deepEqual(errors, []);
    },
);

test(
    'native edited links show the original question and typed decline without either Search resolve route',
    replay,
    async (t) => {
        const restored = streamFixtures.declined;
        assert.ok(restored.ends.kind === 'answer');
        const { question } = restored.ends.answer;
        const encoded = await encodePermalinkState({
            query: question,
            edits: [
                {
                    part: 0,
                    variableText: 'temperature',
                    entry: { entry_kind: 'parsed', part: { variable_text: 'temperature' } },
                },
            ],
        });
        const restore = '/api/search-restore';
        const { page, calls, errors } = await view(
            t,
            new URLSearchParams({ s: encoded, q: 'A different question from the URL' }),
            {
                [restore]: (route) => {
                    assert.deepEqual(route.request().postDataJSON(), { permalink: encoded });
                    return route.fulfill({
                        contentType: 'text/event-stream',
                        body: restored.transcript,
                    });
                },
            },
            { native: true },
        );
        await page.getByRole('heading', { name: question }).waitFor();
        await page
            .getByText(
                'The question asks for no published statistic about a place, a population or a financial flow.',
            )
            .waitFor();
        assert.deepEqual(calls, [`POST ${restore}`]);
        assert.deepEqual(errors, []);
    },
);

test(
    'the native catalogue callout shows country counts without a v1 request',
    replay,
    async (t) => {
        const answer = generatedAnswer('catalogue-kenya.catalogueKenya.json');
        const catalogue = '/api/search-catalogue';
        const { page, calls, errors } = await view(
            t,
            new URLSearchParams({ q: answer.question }),
            {
                '/v2/search/resolve': (route) =>
                    route.fulfill({
                        contentType: 'text/event-stream',
                        body: answerTranscript(answer),
                    }),
                [catalogue]: (route) => {
                    assert.equal(
                        new URL(route.request().url()).searchParams.get('place'),
                        'country/KEN',
                    );
                    return route.fulfill({ json: placeCatalogueKenyaBody });
                },
            },
            { native: true },
        );
        await page
            .getByText(
                'DFO holds aid, debt and development data there, with 900 variables from 12 publishers.',
            )
            .waitFor();
        assert.deepEqual(calls, ['POST /v2/search/resolve', `GET ${catalogue}`]);
        assert.deepEqual(errors, []);
    },
);

test(
    'a refused edited link shows the problem without running the URL question',
    replay,
    async (t) => {
        const restore = '/api/search-restore';
        const { page, calls, errors } = await view(
            t,
            new URLSearchParams({ s: 'broken', q: 'A question that must not run' }),
            {
                [restore]: (route) =>
                    route.fulfill({
                        status: 400,
                        contentType: 'application/problem+json',
                        body: JSON.stringify({
                            type: 'https://developmentfinance.org/problems/request_invalid',
                            status: 400,
                            code: 'request_invalid',
                            action: 'fix',
                            detail: 'The edited search link is invalid.',
                        }),
                    }),
            },
            { native: true },
        );
        await page.getByText('The edited search link is invalid.', { exact: true }).waitFor();
        assert.deepEqual(calls, [`POST ${restore}`]);
        assert.deepEqual(errors, []);
    },
);

test(
    'Start New from a saved v2 dataset asks the server for bare /data during Search rollback',
    replay,
    async (t) => {
        const version = `cv_${'a1'.repeat(16)}`;
        const facts = `/v2/datasets/${spec}/versions/${version}`;
        const { page, calls, errors } = await view(
            t,
            new URLSearchParams({ spec, v: version, iv: '2' }),
            {
                [facts]: (route) =>
                    route.fulfill({
                        json: versionFacts({
                            dataset: spec,
                            id: version,
                            sentence: 'Saved population',
                        }),
                    }),
            },
            { native: true, searchRollback: true },
        );
        await page.getByText('Saved population', { exact: true }).waitFor();

        const [opened] = await Promise.all([
            page.waitForResponse(
                (response) =>
                    response.request().isNavigationRequest() && response.url() === `${ORIGIN}/data`,
            ),
            page.getByRole('button', { name: 'Start New' }).click(),
        ]);
        assert.equal(opened.status(), 200);
        assert.deepEqual(calls, [`GET ${facts}`]);
        assert.deepEqual(errors, []);
    },
);

test(
    'a withdrawn part is named without requesting its data or hiding the surviving snapshot',
    replay,
    async (t) => {
        const version = `cv_${'a1'.repeat(16)}`;
        const facts = `/v2/datasets/${spec}/versions/${version}`;
        const { page, calls, errors } = await view(
            t,
            new URLSearchParams({ share }),
            {
                [`/api/share/${share}`]: (route) =>
                    route.fulfill({
                        json: {
                            id: share,
                            query,
                            mode: 'snapshot',
                            withdrawnParts: [0],
                            refs: [
                                {
                                    partIndex: 1,
                                    specId: spec,
                                    variableText: 'Population',
                                    contentVersion: version,
                                },
                            ],
                        },
                    }),
                [facts]: (route) =>
                    route.fulfill({
                        json: versionFacts({
                            dataset: spec,
                            id: version,
                            sentence: 'Saved population',
                        }),
                    }),
            },
            { native: true },
        );
        await page.getByText('Saved population', { exact: true }).waitFor();
        assert.equal(
            await page.getByText('The data for part 1 was withdrawn.', { exact: true }).count(),
            1,
        );
        assert.deepEqual(calls, [`GET /api/share/${share}`, `GET ${facts}`]);
        assert.deepEqual(errors, []);
    },
);

test('a fully withdrawn historical share never resubmits the question', replay, async (t) => {
    const { page, calls, errors } = await view(t, new URLSearchParams({ share }), {
        [`/api/share/${share}`]: (route) =>
            route.fulfill({
                json: { id: share, query, mode: 'snapshot', refs: [], withdrawnParts: [0] },
            }),
    });
    await page.getByText('The data in this share was withdrawn.', { exact: true }).waitFor();
    assert.deepEqual(calls, [`GET /api/share/${share}`]);
    assert.deepEqual(errors, []);
});

test('the rollback editor does not resubmit a fully withdrawn share', replay, async (t) => {
    const { page, calls, errors } = await view(
        t,
        new URLSearchParams({ share }),
        {
            [`/api/share/${share}`]: (route) =>
                route.fulfill({
                    json: { id: share, query, mode: 'snapshot', refs: [], withdrawnParts: [0] },
                }),
        },
        { editor: true },
    );
    await page.getByText('The data in this share was withdrawn.', { exact: true }).waitFor();
    assert.deepEqual(calls, [`GET /api/share/${share}`]);
    assert.deepEqual(errors, []);
});

test(
    'the rollback editor retains the link when a live share has no safe older reference',
    replay,
    async (t) => {
        const { page, calls, errors } = await view(
            t,
            new URLSearchParams({ share }),
            {
                [`/api/share/${share}`]: (route) =>
                    route.fulfill({
                        json: {
                            id: share,
                            query,
                            mode: 'live',
                            identityVersion: 2,
                            refs: [{ partIndex: 0, specId: spec, contentVersion: null }],
                            v1Refs: [],
                        },
                    }),
            },
            { editor: true },
        );
        await page.getByText('This share is unavailable.', { exact: true }).waitFor();
        assert.equal(new URL(page.url()).searchParams.get('share'), share);
        assert.deepEqual(calls, [`GET /api/share/${share}`]);
        assert.deepEqual(errors, []);
    },
);

test(
    'the mixed rollback editor replays the compatible unpinned part as live data',
    replay,
    async (t) => {
        const inputs: unknown[] = [];
        const heading = 'Current population of Kenya';
        const unpinned = {
            part_index: 0,
            spec_id: spec,
            variable_text: query,
            content_version: null,
            artifact_digest: null,
        };
        const shared = searchShareOf({
            id: share,
            kind: 'search',
            mode: 'live',
            title: query,
            revision: 1,
            slots: [],
            createdAt: '2026-10-01',
            payload: {
                query,
                identity_version: 2,
                version_parts: [{ ...unpinned, identity: { identity_version: 2 } }],
                parts: [{ ...unpinned, identity: reading.spec.identity }],
            },
        });
        assert.ok(shared);
        const { page, calls, errors } = await view(
            t,
            new URLSearchParams({ share }),
            {
                [`/api/share/${share}`]: (route) => route.fulfill({ json: shared }),
                [RESOLVE]: (route) => {
                    inputs.push(route.request().postDataJSON().input);
                    return stream(route, {
                        ...searchAnswer,
                        sentence_plan: [{ kind: 'text', segment: 'heading', text: heading }],
                    });
                },
            },
            { editor: true, versionsRollback: true },
        );
        await page.getByRole('heading', { name: heading }).waitFor();
        assert.deepEqual(inputs, [
            {
                kind: 'dataset_resubmit',
                raw_query: query,
                entries: [
                    {
                        entry_kind: 'identity',
                        identity: reading.spec.identity,
                        variable_text: query,
                    },
                ],
            },
        ]);
        assert.equal(await page.getByText(/Snapshot · data as of|31,415/).count(), 0);
        assert.deepEqual(calls, [`GET /api/share/${share}`, `POST ${RESOLVE}`]);
        assert.deepEqual(errors, []);
    },
);

test(
    'the rollback editor shows the surviving snapshot and names the missing part',
    replay,
    async (t) => {
        const { page, calls, errors } = await view(
            t,
            new URLSearchParams({ share }),
            {
                [`/api/share/${share}`]: snapshotShare('cv_a1', [1]),
                [RESOLVE]: stream,
                [`${frame}/observations`]: (route) => route.fulfill({ json: storedRows }),
            },
            { editor: true },
        );
        await page.getByText('The data for part 2 was withdrawn.', { exact: true }).waitFor();
        assert.deepEqual(
            calls.toSorted(),
            [`GET /api/share/${share}`, `GET ${frame}/observations`, `POST ${RESOLVE}`].toSorted(),
        );
        assert.deepEqual(errors, []);
    },
);

test(
    'native old spec link displays its stored version and downloads its CSV without v1',
    replay,
    async (t) => {
        const version = `cv_${'a1'.repeat(16)}`;
        const facts = `/v2/datasets/${spec}/versions/${version}`;
        const csv = 'year,population\n2021,31415\n';
        const requests: string[] = [];
        const storage = createServer((request, response) => {
            requests.push(`${request.method} ${request.url}`);
            response
                .writeHead(200, {
                    'Content-Type': 'text/csv',
                    'Content-Disposition': 'attachment; filename="population.csv"',
                })
                .end(csv);
        });
        const listening = once(storage, 'listening');
        storage.listen(0, '127.0.0.1');
        await listening;
        t.after(() => storage.close());
        const address = storage.address();
        assert.ok(address && typeof address === 'object');
        const fileUrl = `http://127.0.0.1:${address.port}/population.csv`;
        const { page, calls, errors } = await view(
            t,
            new URLSearchParams({ spec, v: version }),
            {
                [facts]: (route) =>
                    route.fulfill({
                        json: versionFacts({
                            dataset: spec,
                            id: version,
                            sentence: 'Saved population',
                            files: { csv: { href: fileUrl, state: 'stored' } },
                        }),
                    }),
            },
            { native: true, fileUrl },
        );
        await page.getByText('Saved population', { exact: true }).waitFor();
        const [download] = await Promise.all([
            page.waitForEvent('download'),
            page.getByRole('link', { name: 'Download CSV' }).click(),
        ]);
        assert.equal(await readFile(await download.path(), 'utf8'), csv);
        assert.deepEqual(calls, [`GET ${facts}`]);
        assert.deepEqual(requests, ['GET /population.csv']);
        assert.deepEqual(errors, []);
    },
);

test('native old snapshot shows live data when its version is absent', replay, async (t) => {
    const dataset = `/v2/datasets/${spec}`;
    const version = `cv_${'a1'.repeat(16)}`;
    const { page, calls, errors } = await view(
        t,
        new URLSearchParams({ share }),
        {
            [`/api/share/${share}`]: snapshotShare(null),
            [`${dataset}/versions`]: (route) =>
                route.fulfill({
                    json: versionFacts({
                        dataset: spec,
                        id: version,
                        sentence: 'Current population',
                    }),
                }),
        },
        { native: true },
    );
    await page.getByText('Current population', { exact: true }).waitFor();
    await page
        .getByText('This older snapshot did not store a version. These figures are live data.', {
            exact: true,
        })
        .waitFor();
    assert.deepEqual(calls, [`GET /api/share/${share}`, `POST ${dataset}/versions`]);
    assert.deepEqual(errors, []);
});

test(
    'native old share names withdrawn parts without requesting v1 or withdrawn data',
    replay,
    async (t) => {
        const { page, calls, errors } = await view(
            t,
            new URLSearchParams({ share }),
            {
                [`/api/share/${share}`]: (route) =>
                    route.fulfill({
                        json: { id: share, query, mode: 'snapshot', refs: [], withdrawnParts: [0] },
                    }),
            },
            { native: true },
        );
        await page.getByText('The data for part 1 was withdrawn.', { exact: true }).waitFor();
        assert.deepEqual(calls, [`GET /api/share/${share}`]);
        assert.deepEqual(errors, []);
    },
);

test('native old edited link displays its restored answer without v1', replay, async (t) => {
    const restored = streamFixtures.keepAlive;
    assert.equal(restored.ends.kind, 'answer');
    if (restored.ends.kind !== 'answer') throw new Error('answer missing');
    const encoded = await encodePermalinkState({
        query: restored.ends.answer.question,
        edits: [
            {
                part: 0,
                variableText: 'population',
                entry: {
                    entry_kind: 'parsed',
                    part: { variable_text: 'population', entities: [{ text: 'Kenya' }] },
                },
            },
        ],
    });
    const { page, calls, errors } = await view(
        t,
        new URLSearchParams({ s: encoded }),
        {
            '/api/search-restore': (route) => {
                assert.deepEqual(route.request().postDataJSON(), { permalink: encoded });
                return route.fulfill({
                    contentType: 'text/event-stream',
                    body: restored.transcript,
                });
            },
        },
        { native: true },
    );
    await page.getByText('Kenya', { exact: true }).first().waitFor();
    assert.deepEqual(calls, ['POST /api/search-restore']);
    assert.deepEqual(errors, []);
});

test('a restored link shows each stale edit beside its part or question', replay, async (t) => {
    const restored = streamFixtures.keepAlive;
    assert.ok(restored.ends.kind === 'answer');
    const answer = restored.ends.answer;
    const present = 'The saved population edit no longer matches this part.';
    const missing = 'The saved aid edit no longer has a matching part.';
    const warning = (partIndex: number, detail: string) => ({
        code: 'saved_edit_stale',
        severity: 'warn' as const,
        params: { part_index: partIndex },
        detail,
    });
    const [part, ...parts] = answer.parts;
    assert.ok(part);
    const encoded = await encodePermalinkState({
        query: answer.question,
        edits: [
            {
                part: part.index,
                variableText: 'population',
                entry: { entry_kind: 'parsed', part: { variable_text: 'population' } },
            },
            {
                part: 5,
                variableText: 'aid',
                entry: { entry_kind: 'parsed', part: { variable_text: 'aid' } },
            },
        ],
    });
    const { page, calls, errors } = await view(
        t,
        new URLSearchParams({ s: encoded }),
        {
            '/api/search-restore': (route) =>
                route.fulfill({
                    contentType: 'text/event-stream',
                    body: answerTranscript({
                        ...answer,
                        parts: [
                            {
                                ...part,
                                warnings: [...(part.warnings ?? []), warning(part.index, present)],
                            },
                            ...parts,
                        ],
                        warnings: [...(answer.warnings ?? []), warning(5, missing)],
                    }),
                }),
        },
        { native: true },
    );

    await page.getByText('Kenya', { exact: true }).first().waitFor();
    await page
        .locator(`article[data-part="${part.index}"]`)
        .getByRole('status')
        .filter({ hasText: present })
        .waitFor();
    await page.getByRole('status').filter({ hasText: missing }).waitFor();
    assert.equal(await page.getByText(present, { exact: true }).count(), 1);
    assert.equal(await page.getByText(missing, { exact: true }).count(), 1);
    assert.deepEqual(calls, ['POST /api/search-restore']);
    assert.deepEqual(errors, []);
});

test('native old snapshot share reads its stored version without v1', replay, async (t) => {
    const version = `cv_${'a1'.repeat(16)}`;
    const facts = `/v2/datasets/${spec}/versions/${version}`;
    const { page, calls, errors } = await view(
        t,
        new URLSearchParams({ share }),
        {
            [`/api/share/${share}`]: snapshotShare(version),
            [facts]: (route) =>
                route.fulfill({
                    json: versionFacts({ dataset: spec, id: version, sentence: 'Saved snapshot' }),
                }),
        },
        { native: true },
    );
    await page.getByText('Saved snapshot', { exact: true }).waitFor();
    assert.deepEqual(calls, [`GET /api/share/${share}`, `GET ${facts}`]);
    assert.deepEqual(errors, []);
});
