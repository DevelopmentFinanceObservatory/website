import assert from 'node:assert/strict';
import { join } from 'node:path';
import test, { after, before } from 'node:test';

import { build } from 'esbuild';
import { chromium, type Browser, type Route } from 'playwright-core';

import { encodePermalinkState, type PermalinkEdit } from '../../src/lib/search/permalink.ts';
import { artifact, definition } from '../../src/lib/search/test/fixtures/dataset-documents.ts';
import { definiteSingle } from '../../src/lib/search/test/fixtures/definite-single.ts';
import { definite, resolution } from '../../src/lib/search/test/fixtures/resolution.ts';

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
                import LegacySearchLink from '@/components/organisms/DataSearch/LegacySearchLink';
                createRoot(document.querySelector('main')).render(
                    <LegacySearchLink link={location.search.slice(1)} />
                );`,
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
                                ? 'export const useRouter = () => ({ push: (href) => location.assign(href) });'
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
) => {
    const page = await browser.newPage();
    page.setDefaultTimeout(5000);
    const errors: string[] = [];
    const calls: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.route('**/*', async (route) => {
        const { origin, pathname } = new URL(route.request().url());
        if (origin === ORIGIN && pathname === '/data') {
            return route.fulfill({
                contentType: 'text/html',
                body: '<!doctype html><main></main>',
            });
        }
        if (origin === ORIGIN && pathname === '/api/events') return route.fulfill({ status: 204 });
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

test(
    'a historical snapshot share renders frozen rows and keeps its stable download',
    replay,
    async (t) => {
        const { page, calls, errors } = await view(t, new URLSearchParams({ share }), {
            [`/api/share/${share}`]: (route) =>
                route.fulfill({
                    json: {
                        id: share,
                        query,
                        mode: 'snapshot',
                        createdAt: '2026-10-01',
                        refs: [
                            {
                                partIndex: 0,
                                variableText: 'population',
                                specId: spec,
                                identity: reading.spec.identity,
                                contentVersion: 'cv_a1',
                                operations: [],
                                entityGroups: null,
                                assumptions: null,
                            },
                        ],
                    },
                }),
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
