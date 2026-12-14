/**
 * `useSearchRunV2`, driven through hookRuntime.ts against a scripted
 * `fetch`: the Studio offer before any part, a new run aborting the old one,
 * each action's request on the wire (checked against the contract), the
 * route 7 cache and the preview reads. The hook is bundled with `react`
 * aliased to hookRuntime.ts.
 */
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { after, afterEach, before, test } from 'node:test';

import { build } from 'esbuild';

import type { renderHook as RenderHook } from '../../../studio/test/hookRuntime.ts';
import type { AnswerEvent, OptionPage, Route } from '../types.ts';
import type { useSearchRunV2 as UseSearchRunV2 } from '../useSearchRunV2.ts';
import { answerEvents, generatedAnswer, sseFrame } from './fixtures/streams.ts';
import { assertSchema, fixtureAsk, fixtureEdit } from './runFixtures.ts';

const REPO = join(import.meta.dirname, '../../../../..');

let out: string;
let useSearchRunV2: typeof UseSearchRunV2;
let renderHook: typeof RenderHook;

before(async () => {
    out = await mkdtemp(join(tmpdir(), 'use-search-run-v2-'));

    const file = join(out, 'useSearchRunV2.mjs');

    await build({
        stdin: {
            contents: [
                "export { useSearchRunV2 } from './src/lib/search/v2/useSearchRunV2.ts';",
                "export { renderHook } from './src/lib/studio/test/hookRuntime.ts';",
            ].join('\n'),
            resolveDir: REPO,
            loader: 'ts',
        },
        absWorkingDir: REPO,
        bundle: true,
        platform: 'node',
        format: 'esm',
        outfile: file,
        alias: { '@': './src', react: './src/lib/studio/test/hookRuntime.ts' },
        logLevel: 'error',
    });

    ({ useSearchRunV2, renderHook } = await import(pathToFileURL(file).href));
});

after(async () => {
    await rm(out, { recursive: true, force: true });
});

const realFetch = globalThis.fetch;

afterEach(() => {
    globalThis.fetch = realFetch;
});

type Sent = { method: string; url: URL; body: unknown; signal: AbortSignal | null };

/** An event stream the test writes to; an abort of the request errors it
 *  as a browser does. */
const openStream = (signal: AbortSignal | null | undefined) => {
    let controller!: ReadableStreamDefaultController<Uint8Array>;
    const body = new ReadableStream<Uint8Array>({
        start(c) {
            controller = c;
        },
    });
    signal?.addEventListener('abort', () =>
        controller.error(new DOMException('aborted', 'AbortError')),
    );

    return {
        response: new Response(body, { headers: { 'content-type': 'text/event-stream' } }),
        send: (event: AnswerEvent) => controller.enqueue(new TextEncoder().encode(sseFrame(event))),
    };
};

type Stream = ReturnType<typeof openStream>;

const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
    });

/** Script `fetch`: every request is recorded and answered by `answer`. */
const scriptFetch = (answer: (sent: Sent, init: RequestInit | undefined) => Response) => {
    const sent: Sent[] = [];

    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
        const request: Sent = {
            method: init?.method ?? 'GET',
            url: new URL(String(input), 'https://site.test'),
            body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined,
            signal: init?.signal ?? null,
        };
        sent.push(request);
        return answer(request, init);
    }) as typeof fetch;

    return sent;
};

/** Route 4's stream for each request, in the order they are sent. */
const streamsByRequest = () => {
    const streams: Stream[] = [];
    const sent = scriptFetch((request) => {
        assert.equal(request.url.pathname, '/v2/search/resolve');
        const stream = openStream(request.signal);
        streams.push(stream);
        return stream.response;
    });
    return { sent, streams };
};

const single = generatedAnswer('definite-single.definiteSingle.json');
const twoParts = generatedAnswer('served-options.servedMulti.json');

const routed = (route: Route): AnswerEvent[] =>
    answerEvents({ ...twoParts, route }).map((event) =>
        event.event === 'interpretation' ? { ...event, data: { ...event.data, route } } : event,
    );

for (const mode of ['offer', 'auto'] as const) {
    test(`the ${mode} route shows before any part, and the parts follow`, async () => {
        const { sent, streams } = streamsByRequest();
        const hook = renderHook(() => useSearchRunV2());

        hook.result().run('ODA to Kenya', { studioRouting: true });
        await hook.settle();
        assert.equal(hook.result().phase, 'interpreting');
        assertSchema('AnswerRequest', sent[0]?.body);
        assert.deepEqual(sent[0]?.body, { question: 'ODA to Kenya', route: true });

        const events = routed({ mode, probability: 0.8 });
        const stream = streams[0]!;
        stream.send(events[0]!);
        stream.send(events[1]!);
        await hook.settle();

        // The pause: `interpretation` is in, no part yet.
        assert.equal(hook.result().phase, 'interpreted');
        assert.deepEqual(hook.result().parts, []);
        assert.equal(hook.result().move, mode);

        for (const event of events.slice(2)) stream.send(event);
        await hook.settle();
        assert.equal(hook.result().phase, 'answered');
        assert.equal(hook.result().parts.length, twoParts.parts.length);
        assert.equal(hook.result().move, mode);
        hook.unmount();
    });
}

test('a new run aborts the run in flight, and its late events are dropped', async () => {
    const { sent, streams } = streamsByRequest();
    const hook = renderHook(() => useSearchRunV2());

    hook.result().run('first');
    await hook.settle();
    const [accepted, interpretation] = answerEvents(twoParts);
    streams[0]!.send(accepted!);
    streams[0]!.send(interpretation!);
    await hook.settle();
    assert.equal(hook.result().phase, 'interpreted');

    hook.result().run('second');
    await hook.settle();
    assert.equal(sent[0]?.signal?.aborted, true);
    assert.equal(hook.result().phase, 'interpreting');
    assert.deepEqual(hook.result().request, { question: 'second' });

    for (const event of answerEvents(single)) streams[1]!.send(event);
    await hook.settle();
    assert.equal(hook.result().phase, 'answered');
    assert.deepEqual(hook.result().answer, single);
    assert.equal(hook.result().failure, null);
    hook.unmount();
});

test('unmount and reset abort the run in flight', async () => {
    const { sent } = streamsByRequest();
    const hook = renderHook(() => useSearchRunV2());

    hook.result().run('first');
    await hook.settle();
    hook.result().reset();
    await hook.settle();
    assert.equal(sent[0]?.signal?.aborted, true);
    assert.equal(hook.result().phase, 'idle');

    hook.result().run('second');
    await hook.settle();
    hook.unmount();
    assert.equal(sent[1]?.signal?.aborted, true);
});

/** Answer route 4 with `answerFor(body)` whole, and the version path with
 *  `versions`; record everything. */
const scriptAnswers = (
    answerFor: (body: unknown) => typeof single,
    extra: (request: Sent) => Response | null = () => null,
) =>
    scriptFetch((request) => {
        if (request.url.pathname === '/v2/search/resolve') {
            const answer = answerFor(request.body);
            const body = answerEvents(answer).map(sseFrame).join('');
            return new Response(body, { headers: { 'content-type': 'text/event-stream' } });
        }
        const response = extra(request);
        assert.ok(response, `unscripted ${request.method} ${request.url.pathname}`);
        return response;
    });

const VERSION = 'cv_0123456789abcdef0123456789abcdef';
const ROWS = { items: [{ period: '2022', value: 1.5 }] };

const versionPath = (request: Sent): Response | null => {
    const match = /^\/v2\/datasets\/([^/]+)\/versions$/.exec(request.url.pathname);
    if (request.method === 'POST' && match) {
        assertSchema('VersionRequest', request.body);
        return json({ id: VERSION, dataset: decodeURIComponent(match[1]!), files: {} });
    }
    if (request.url.pathname.endsWith(`/versions/${VERSION}/data`)) {
        assert.equal(request.url.searchParams.get('format'), 'json');
        return json(ROWS);
    }
    return null;
};

test('after the answer, each definite part gets one version request and its rows', async () => {
    const answer = generatedAnswer('method-bound.methodBound.json');
    const definite = answer.parts.flatMap((part) =>
        part.status === 'definite' ? [part.dataset.id] : [],
    );
    assert.ok(definite.length > 0);
    assert.ok(answer.parts.some((part) => part.preview));

    const sent = scriptAnswers(() => answer, versionPath);
    const hook = renderHook(() => useSearchRunV2());

    hook.result().run('question');
    await hook.settle();

    assert.equal(hook.result().phase, 'answered');
    // The part's own preview object shows as sent.
    assert.deepEqual(
        hook.result().parts.map(({ part }) => part.preview),
        answer.parts.map((part) => part.preview),
    );
    for (const dataset of new Set(definite)) {
        assert.deepEqual(hook.result().previews[dataset], {
            phase: 'ready',
            version: VERSION,
            rows: ROWS,
        });
    }
    assert.equal(
        sent.filter((request) => request.url.pathname.endsWith('/versions')).length,
        new Set(definite).size,
    );
    hook.unmount();
});

test('dataset posts {"base": id} to route 4 and shows its part at the index', async () => {
    const described = single;
    const id = described.parts[0]!.status === 'definite' ? described.parts[0]!.dataset.id : '';
    const sent = scriptAnswers(
        (body) =>
            (body as { base?: string }).base
                ? described
                : generatedAnswer('multi-candidate.multiCandidate.json'),
        versionPath,
    );
    const hook = renderHook(() => useSearchRunV2());

    hook.result().run('question');
    await hook.settle();
    hook.result().dataset(0, id);
    await hook.settle();

    const posted = sent.filter((r) => r.url.pathname === '/v2/search/resolve')[1];
    assert.deepEqual(posted?.body, { base: id });
    assertSchema('AnswerRequest', posted?.body);
    assert.equal(hook.result().actions[0]?.phase, 'answered');
    assert.deepEqual(hook.result().parts[0], { index: 0, part: described.parts[0] });
    assert.equal(hook.result().previews[id]?.phase, 'ready');
    hook.unmount();
});

test('ask reruns route 4 with the alternative request as given', async () => {
    const ask = fixtureAsk();
    const sent = scriptAnswers(() => single, versionPath);
    const hook = renderHook(() => useSearchRunV2());

    hook.result().ask(ask);
    await hook.settle();

    assert.deepEqual(sent[0]?.body, ask);
    assertSchema('AnswerRequest', sent[0]?.body);
    assert.deepEqual(hook.result().request, ask);
    assert.equal(hook.result().phase, 'answered');
    hook.unmount();
});

// Route 5 is not served yet; this stub answers it as the contract says.
test('edit posts the edit to route 5, then asks route 4 for the stored dataset', async () => {
    const edit = fixtureEdit();
    const stored = 'spec_0123456789abcdef0123456789abcdef';
    const sent = scriptAnswers(
        (body) => ((body as { base?: string }).base ? single : twoParts),
        (request) =>
            request.method === 'POST' && request.url.pathname === '/v2/datasets'
                ? json({ id: stored, sentence: 'Edited.' }, 201)
                : versionPath(request),
    );
    const hook = renderHook(() => useSearchRunV2());

    hook.result().run('question');
    await hook.settle();
    hook.result().edit(1, edit);
    await hook.settle();

    const route5 = sent.find((r) => r.url.pathname === '/v2/datasets');
    assert.equal(route5?.method, 'POST');
    assert.deepEqual(route5?.body, edit);
    assertSchema('DatasetCreateRequest', route5?.body);
    const route4 = sent.filter((r) => r.url.pathname === '/v2/search/resolve')[1];
    assert.deepEqual(route4?.body, { base: stored });
    assert.deepEqual(hook.result().parts[1], { index: 1, part: single.parts[0] });
    hook.unmount();
});

test('an edit route 5 refuses fails that part with the problem', async () => {
    const problem = { title: 'Invalid', status: 400, code: 'request_invalid', action: 'fix' };
    scriptAnswers(
        () => twoParts,
        (request) =>
            request.url.pathname === '/v2/datasets' ? json(problem, 400) : versionPath(request),
    );
    const hook = renderHook(() => useSearchRunV2());

    hook.result().run('question');
    await hook.settle();
    hook.result().edit(0, fixtureEdit());
    await hook.settle();

    assert.deepEqual(hook.result().actions[0], {
        phase: 'failed',
        kind: 'edit',
        failure: { kind: 'problem', problem, status: 400 },
    });
    assert.deepEqual(hook.result().parts[0]?.part, twoParts.parts[0]);
    hook.unmount();
});

test('options reads route 7 once per dataset, role and page, and only when asked', async () => {
    const page: OptionPage = {
        items: [{ id: 'country/KEN', label: 'Kenya' }],
        next_page_token: 'p2',
    };
    let failNext = false;
    const sent = scriptFetch((request) => {
        assert.match(request.url.pathname, /^\/v2\/datasets\/[^/]+\/options$/);
        if (failNext) {
            failNext = false;
            return json({ code: 'upstream_unavailable', action: 'retry', status: 503 }, 503);
        }
        return json(page);
    });
    const hook = renderHook(() => useSearchRunV2());
    const { options } = hook.result();

    assert.equal(sent.length, 0);
    assertSchema('OptionPage', await options('spec_a', 'recipient'));
    await options('spec_a', 'recipient');
    await Promise.all([options('spec_a', 'recipient', 'p2'), options('spec_a', 'recipient', 'p2')]);
    await options('spec_a', 'provider');
    await options('spec_b', 'recipient');

    assert.deepEqual(
        sent.map((r) => `${r.url.pathname}${r.url.search}`),
        [
            '/v2/datasets/spec_a/options?role=recipient',
            '/v2/datasets/spec_a/options?role=recipient&page_token=p2',
            '/v2/datasets/spec_a/options?role=provider',
            '/v2/datasets/spec_b/options?role=recipient',
        ],
    );

    // A failed read is not kept.
    failNext = true;
    await assert.rejects(options('spec_c', 'place'));
    await options('spec_c', 'place');
    assert.equal(sent.length, 6);
    hook.unmount();
});
