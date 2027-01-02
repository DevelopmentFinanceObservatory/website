/**
 * `useSearchRunV2`, driven through hookRuntime.ts against a scripted
 * `fetch`: the Studio offer before any part, a new run aborting the old one,
 * each action's request on the wire (checked against the contract), the
 * route 7 cache, the preview reads made only when asked, failureOf, and a
 * role picker over the cache (useOptionPicker). The hooks are bundled with
 * `react` aliased to hookRuntime.ts.
 */
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { after, afterEach, before, mock, test } from 'node:test';

import { build } from 'esbuild';

import type { renderHook as RenderHook } from '../../../studio/test/hookRuntime.ts';
import type { AnswerEvent, OptionPage, Route } from '../types.ts';
import type { DatasetsRequestError as DatasetsRequestErrorClass } from '../datasets.ts';
import type { useOptionPicker as UseOptionPicker } from '../useOptionPicker.ts';
import type {
    failureOf as FailureOf,
    useSearchRunV2 as UseSearchRunV2,
} from '../useSearchRunV2.ts';
import { isFinal } from '../run.ts';
import {
    activeBaseYears,
    activePrices,
    BASE_YEAR_ROLE,
    CURRENCY_ROLE,
    currencyRows,
    isKnownOption,
    partLabels,
    pickerCurrent,
    pickerOptions,
    pickerRole,
    previewTable,
} from '../view.ts';
import { answerEvents, generatedAnswer, sseFrame } from './fixtures/streams.ts';
import { recordedAnswer, recordedExchanges, recordedOptions } from './recordedJourney.ts';
import { assertSchema, fixtureAsk, fixtureEdit } from './runFixtures.ts';
import { apisHeaders, jobBody, problemBody, versionFacts } from '../../../test/contractBodies.ts';
import { contractExempt } from '../../../test/contractReplies.ts';

const REPO = join(import.meta.dirname, '../../../../..');

let out: string;
let useSearchRunV2: typeof UseSearchRunV2;
let useOptionPicker: typeof UseOptionPicker;
let failureOf: typeof FailureOf;
let DatasetsRequestError: typeof DatasetsRequestErrorClass;
let PREVIEW_RETRY_MS: number;
let renderHook: typeof RenderHook;

before(async () => {
    out = await mkdtemp(join(tmpdir(), 'use-search-run-v2-'));

    const file = join(out, 'useSearchRunV2.mjs');

    await build({
        stdin: {
            contents: [
                "export { failureOf, useSearchRunV2 } from './src/lib/search/v2/useSearchRunV2.ts';",
                "export { useOptionPicker } from './src/lib/search/v2/useOptionPicker.ts';",
                "export { DatasetsRequestError, PREVIEW_RETRY_MS } from './src/lib/search/v2/datasets.ts';",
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

    ({
        useSearchRunV2,
        useOptionPicker,
        failureOf,
        DatasetsRequestError,
        PREVIEW_RETRY_MS,
        renderHook,
    } = await import(pathToFileURL(file).href));
});

after(async () => {
    await rm(out, { recursive: true, force: true });
});

const realFetch = globalThis.fetch;

afterEach(() => {
    globalThis.fetch = realFetch;
});

type Sent = {
    method: string;
    url: URL;
    body: unknown;
    headers: Headers;
    signal: AbortSignal | null;
};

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

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
    new Response(JSON.stringify(body), {
        status,
        headers: {
            'content-type': status >= 400 ? 'application/problem+json' : 'application/json',
            ...headers,
        },
    });

/** Script `fetch`: every request is recorded and answered by `answer`. */
const scriptFetch = (answer: (sent: Sent, init: RequestInit | undefined) => Response) => {
    const sent: Sent[] = [];

    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) =>
        apisHeaders(
            init?.method ?? 'GET',
            String(input),
            await (async (): Promise<Response> => {
                const request: Sent = {
                    method: init?.method ?? 'GET',
                    url: new URL(String(input), 'https://site.test'),
                    body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined,
                    headers: new Headers(init?.headers),
                    signal: init?.signal ?? null,
                };
                sent.push(request);
                return answer(request, init);
            })(),
        )) as typeof fetch;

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
const ROWS = {
    items: [
        { stat_var: 'Amount', stat_var_label: 'Aid disbursed', time_period: '2022', value: 1.5 },
    ],
};

const versionPath = (request: Sent): Response | null => {
    const match = /^\/v2\/datasets\/([^/]+)\/versions$/.exec(request.url.pathname);
    if (request.method === 'POST' && match) {
        assertSchema('VersionRequest', request.body);
        return json(versionFacts({ id: VERSION, dataset: decodeURIComponent(match[1]!) }));
    }
    if (request.url.pathname.endsWith(`/versions/${VERSION}/data`)) {
        assert.equal(request.url.searchParams.get('format'), 'json');
        return json(ROWS);
    }
    const facts = new RegExp(`/datasets/([^/]+)/versions/${VERSION}$`).exec(request.url.pathname);
    if (facts) return json(versionFacts({ id: VERSION, dataset: facts[1]! }));
    return null;
};

const isVersionRequest = (request: Sent) =>
    request.method === 'POST' && /^\/v2\/datasets\/[^/]+\/versions$/.test(request.url.pathname);

test("an answer reads no rows; preview reads a dataset's rows once, when asked", async () => {
    const answer = generatedAnswer('method-bound.methodBound.json');
    const part = answer.parts.find((entry) => entry.status === 'definite');
    assert.ok(part?.status === 'definite');
    const id = part.dataset.id;

    const sent = scriptAnswers(() => answer, versionPath);
    const hook = renderHook(() => useSearchRunV2());

    hook.result().run('question');
    await hook.settle();

    assert.equal(hook.result().phase, 'answered');
    // The part's own preview object shows as sent, and nothing more is read.
    assert.deepEqual(
        hook.result().parts.map(({ part: shown }) => shown.preview),
        answer.parts.map((entry) => entry.preview),
    );
    assert.deepEqual(hook.result().previews, {});
    assert.equal(sent.length, 1);

    hook.result().preview(id);
    await hook.settle();
    hook.result().preview(id);
    await hook.settle();

    const preview = hook.result().previews[id];
    assert.deepEqual(preview, {
        phase: 'ready',
        version: VERSION,
        dataset: id,
        rows: ROWS,
        summary: versionFacts({ id: VERSION, dataset: id }),
    });
    // The table PartView shows under the preview value.
    assert.ok(preview?.phase === 'ready');
    assert.deepEqual(previewTable(preview.rows), {
        columns: [
            { key: 'time_period', label: 'Year' },
            { key: 'stat_var_label', label: 'Variable' },
            { key: 'value', label: 'Value' },
        ],
        rows: [['2022', 'Aid disbursed', '1.5']],
        more: false,
    });
    const versions = sent.filter(isVersionRequest);
    assert.equal(versions.length, 1);
    assert.equal(versions[0]?.headers.get('prefer'), 'wait=5');
    assert.equal(sent.length, 3);
    hook.unmount();
});

const JOB_ID = 'job_01J0000000000000000000000A';
const JOB = `/v2/jobs/${JOB_ID}`;

const pending = (dataset: string, retryAfter: string) =>
    new Response(JSON.stringify(jobBody({ id: JOB_ID, dataset, status: 'queued' })), {
        status: 202,
        headers: {
            'content-type': 'application/json',
            location: JOB,
            'retry-after': retryAfter,
        },
    });

test('a preview whose version is building waits the Retry-After, then follows the job to the rows of the dataset its result names', async () => {
    const id = 'spec_0123456789abcdef0123456789abcdef';
    // Route 8 maps the id: the job's result names the version under another dataset.
    const mapped = 'spec_fedcba9876543210fedcba9876543210';
    let reads = 0;
    const sent = scriptFetch((request) => {
        if (isVersionRequest(request)) return pending(id, '1');
        if (request.url.pathname === JOB) {
            reads += 1;
            return reads === 1
                ? new Response(
                      JSON.stringify(jobBody({ id: JOB_ID, dataset: mapped, status: 'running' })),
                      {
                          headers: { 'content-type': 'application/json', 'retry-after': '0' },
                      },
                  )
                : json(
                      jobBody({
                          id: JOB_ID,
                          dataset: mapped,
                          status: 'succeeded',
                          result: {
                              kind: 'version',
                              version: VERSION,
                              href: `/v2/datasets/${mapped}/versions/${VERSION}`,
                              files: {},
                          },
                      }),
                  );
        }
        const response = versionPath(request);
        assert.ok(response, `unscripted ${request.method} ${request.url.pathname}`);
        return response;
    });
    const hook = renderHook(() => useSearchRunV2());
    const methods = () => sent.map((request) => request.method);

    mock.timers.enable({ apis: ['setTimeout'] });
    hook.result().preview(id);
    await hook.settle();
    // Retry-After: 1 holds the first job read back.
    mock.timers.tick(999);
    await hook.settle();
    assert.deepEqual(methods(), ['POST']);
    mock.timers.tick(1);
    await hook.settle();
    assert.deepEqual(methods(), ['POST', 'GET']);
    // Retry-After: 0 still waits PREVIEW_RETRY_MS before the next job read.
    mock.timers.tick(PREVIEW_RETRY_MS - 1);
    await hook.settle();
    assert.deepEqual(methods(), ['POST', 'GET']);
    mock.timers.tick(1);
    await hook.settle();
    mock.timers.reset();

    assert.deepEqual(hook.result().previews[id], {
        phase: 'ready',
        version: VERSION,
        dataset: mapped,
        rows: ROWS,
        summary: versionFacts({ id: VERSION, dataset: mapped }),
    });
    assert.deepEqual(
        sent.map((request) => `${request.method} ${request.url.pathname}`),
        [
            `POST /v2/datasets/${id}/versions`,
            `GET ${JOB}`,
            `GET ${JOB}`,
            `GET /v2/datasets/${mapped}/versions/${VERSION}/data`,
            `GET /v2/datasets/${mapped}/versions/${VERSION}`,
        ],
    );
    hook.unmount();
});

test('a job whose result is no version fails the preview, and its link is not read', async () => {
    const id = 'spec_0123456789abcdef0123456789abcdef';
    const sent = scriptFetch((request) =>
        isVersionRequest(request)
            ? pending(id, '0')
            : contractExempt(
                  json(
                      jobBody({
                          id: JOB_ID,
                          dataset: id,
                          status: 'succeeded',
                          result: {
                              kind: 'export',
                              version: VERSION,
                              href: `/v2/datasets/${id}/versions/${VERSION}`,
                              files: {},
                          },
                      }),
                  ),
                  'a result kind the contract does not list',
              ),
    );
    const hook = renderHook(() => useSearchRunV2());

    mock.timers.enable({ apis: ['setTimeout'] });
    hook.result().preview(id);
    await hook.settle();
    mock.timers.tick(PREVIEW_RETRY_MS);
    await hook.settle();
    mock.timers.reset();

    assert.equal(hook.result().previews[id]?.phase, 'failed');
    assert.equal(sent.length, 2);
    hook.unmount();
});

test('a preview asked again while its job is pending joins the job and posts no new version request', async () => {
    const id = 'spec_0123456789abcdef0123456789abcdef';
    let failJobRead = true;
    const sent = scriptFetch((request) => {
        if (isVersionRequest(request)) return pending(id, '0');
        if (request.url.pathname === JOB) {
            if (failJobRead) {
                failJobRead = false;
                throw new TypeError('network down');
            }
            return json(
                jobBody({
                    id: JOB_ID,
                    dataset: id,
                    status: 'succeeded',
                    result: {
                        kind: 'version',
                        version: VERSION,
                        href: `/v2/datasets/${id}/versions/${VERSION}`,
                        files: {},
                    },
                }),
            );
        }
        if (request.url.pathname.endsWith(VERSION))
            return json(problemBody(503, 'upstream_unavailable'), 503);
        const response = versionPath(request);
        assert.ok(response, `unscripted ${request.method} ${request.url.pathname}`);
        return response;
    });
    const hook = renderHook(() => useSearchRunV2());

    mock.timers.enable({ apis: ['setTimeout'] });
    hook.result().preview(id);
    hook.result().preview(id);
    await hook.settle();
    mock.timers.tick(PREVIEW_RETRY_MS);
    await hook.settle();
    mock.timers.reset();
    assert.equal(hook.result().previews[id]?.phase, 'failed');

    hook.result().preview(id);
    await hook.settle();

    const preview = hook.result().previews[id];

    // The rows show though the version's facts cannot be read.
    assert.deepEqual(preview?.phase === 'ready' && [preview.rows, preview.summary], [ROWS, {}]);
    assert.equal(sent.filter(isVersionRequest).length, 1);
    hook.unmount();
});

test('a preview whose job failed is asked of route 8 again', async () => {
    const id = 'spec_0123456789abcdef0123456789abcdef';
    let jobFailed = false;
    const sent = scriptFetch((request) => {
        if (isVersionRequest(request) && !jobFailed) {
            jobFailed = true;
            return pending(id, '0');
        }
        if (request.url.pathname === JOB) {
            return json(
                jobBody({
                    id: JOB_ID,
                    dataset: id,
                    status: 'failed',
                    problem: problemBody(500, 'build_failed'),
                }),
            );
        }
        const response = versionPath(request);
        assert.ok(response, `unscripted ${request.method} ${request.url.pathname}`);
        return response;
    });
    const hook = renderHook(() => useSearchRunV2());

    mock.timers.enable({ apis: ['setTimeout'] });
    hook.result().preview(id);
    await hook.settle();
    mock.timers.tick(PREVIEW_RETRY_MS);
    await hook.settle();
    mock.timers.reset();
    assert.equal(hook.result().previews[id]?.phase, 'failed');

    hook.result().preview(id);
    await hook.settle();
    assert.equal(hook.result().previews[id]?.phase, 'ready');
    // The failed job was read before the second version request.
    assert.deepEqual(
        sent.map((request) => `${request.method} ${request.url.pathname}`).slice(0, 3),
        [`POST /v2/datasets/${id}/versions`, `GET ${JOB}`, `POST /v2/datasets/${id}/versions`],
    );
    hook.unmount();
});

/** A response the test releases later. */
const deferred = () => {
    let release!: (response: Response) => void;
    const promise = new Promise<Response>((resolve) => {
        release = resolve;
    });
    return { promise, release };
};

test('a part action at an index leaves a preview in flight to finish', async () => {
    const answer = generatedAnswer('method-bound.methodBound.json');
    const index = answer.parts.findIndex((entry) => entry.status === 'definite');
    const part = answer.parts[index];
    assert.ok(part?.status === 'definite');
    const id = part.dataset.id;
    const version = deferred();

    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) =>
        apisHeaders(
            init?.method ?? 'GET',
            String(input),
            await (async (): Promise<Response> => {
                const url = new URL(String(input), 'https://site.test');
                if (url.pathname === '/v2/search/resolve') {
                    const body = answerEvents(answer).map(sseFrame).join('');
                    return new Response(body, { headers: { 'content-type': 'text/event-stream' } });
                }
                if (url.pathname.endsWith('/versions') && init?.method === 'POST') {
                    return version.promise;
                }
                return json(ROWS);
            })(),
        )) as typeof fetch;
    const hook = renderHook(() => useSearchRunV2());

    hook.result().run('question');
    await hook.settle();
    hook.result().preview(id);
    await hook.settle();
    hook.result().dataset(index, id);
    await hook.settle();
    hook.result().dataset(index, id);
    await hook.settle();
    assert.equal(hook.result().previews[id]?.phase, 'loading');

    version.release(json(versionFacts({ id: VERSION, dataset: id })));
    await hook.settle();
    assert.deepEqual(hook.result().previews[id], {
        phase: 'ready',
        version: VERSION,
        dataset: id,
        rows: ROWS,
        summary: versionFacts({ id: VERSION, dataset: id }),
    });
    hook.unmount();
});

test("a preview of a replaced run that fails leaves the current run's preview alone", async () => {
    const answer = generatedAnswer('method-bound.methodBound.json');
    const part = answer.parts.find((entry) => entry.status === 'definite');
    assert.ok(part?.status === 'definite');
    const id = part.dataset.id;
    const versions: ReturnType<typeof deferred>[] = [];

    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) =>
        apisHeaders(
            init?.method ?? 'GET',
            String(input),
            await (async (): Promise<Response> => {
                const url = new URL(String(input), 'https://site.test');
                if (url.pathname === '/v2/search/resolve') {
                    const body = answerEvents(answer).map(sseFrame).join('');
                    return new Response(body, { headers: { 'content-type': 'text/event-stream' } });
                }
                assert.equal(init?.method, 'POST');
                const version = deferred();
                versions.push(version);
                return version.promise;
            })(),
        )) as typeof fetch;
    const hook = renderHook(() => useSearchRunV2());

    hook.result().run('first');
    await hook.settle();
    hook.result().preview(id);
    await hook.settle();

    hook.result().run('second');
    await hook.settle();
    hook.result().preview(id);
    await hook.settle();
    assert.equal(versions.length, 2);

    // The first run's read settles late, with a refusal.
    versions[0]!.release(json(problemBody(500, 'internal_error'), 500));
    await hook.settle();
    assert.equal(hook.result().previews[id]?.phase, 'loading');

    // The current run's read is still the one in flight; asking again sends nothing.
    hook.result().preview(id);
    await hook.settle();
    assert.equal(versions.length, 2);
    hook.unmount();
});

test('failureOf passes on the problem document of a refused version request', () => {
    const problem = problemBody(422, 'too_many_rows', {
        next: [{ method: 'GET', href: '/v2/datasets/spec_a' }],
    });

    assert.deepEqual(
        failureOf(Object.assign(new Error('Too many.'), { status: 422, code: 'x', problem })),
        { kind: 'problem', problem, status: 422 },
    );
});

test('failureOf keeps the status and code of a refusal with no problem document', () => {
    const versionPathError = Object.assign(new Error('This version has no csv file ready yet.'), {
        status: 503,
        code: 'file_pending',
    });

    // A refusal that says a retry cannot outlive it is believed over its status.
    const refused = failureOf(
        Object.assign(new Error('Bad link.'), { status: 502, code: 'x', retryable: false }),
    );

    assert.equal(refused.kind === 'problem' && refused.problem.action, 'stop');
    assert.deepEqual(failureOf(versionPathError), {
        kind: 'problem',
        problem: {
            type: 'about:blank',
            code: 'file_pending',
            action: 'retry',
            status: 503,
            detail: 'This version has no csv file ready yet.',
        },
        status: 503,
    });
    assert.deepEqual(
        failureOf(Object.assign(new Error('Gone.'), { status: 404, code: 'not_found' })),
        {
            kind: 'problem',
            problem: {
                type: 'about:blank',
                code: 'not_found',
                action: 'stop',
                status: 404,
                detail: 'Gone.',
            },
            status: 404,
        },
    );
    assert.deepEqual(
        failureOf(new DatasetsRequestError('The rows read answered 502.', 502, null)),
        {
            kind: 'transport',
            code: 'unreadable',
            message: 'The rows read answered 502.',
            status: 502,
        },
    );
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
    assert.deepEqual(hook.result().previews, {});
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
                ? json({ id: stored, sentence: 'Edited.' }, 201, {
                      location: `/v2/datasets/${stored}`,
                  })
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
    const problem = problemBody(400, 'request_invalid', { title: 'Invalid' });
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
        items: [{ kind: 'entity', id: 'country/KEN', label: 'Kenya', edits: [] }],
        partial: false,
        next_page_token: 'p2',
    };
    let failNext = false;
    const sent = scriptFetch((request) => {
        assert.match(request.url.pathname, /^\/v2\/datasets\/[^/]+\/options$/);
        if (failNext) {
            failNext = false;
            return json(problemBody(503, 'upstream_unavailable'), 503);
        }
        return json(page);
    });
    const hook = renderHook(() => useSearchRunV2());
    const { options } = hook.result();

    assert.equal(sent.length, 0);
    assertSchema('OptionPage', (await options('spec_a', 'recipient')).page);
    await options('spec_a', 'recipient');
    await Promise.all([options('spec_a', 'recipient', 'p2'), options('spec_a', 'recipient', 'p2')]);
    await options('spec_a', 'provider');
    await options('spec_b', 'recipient');

    assert.deepEqual(
        sent.map((r) => `${r.url.pathname}${r.url.search}`),
        [
            '/v2/datasets/spec_a/options?axis=recipient&page_size=500',
            '/v2/datasets/spec_a/options?axis=recipient&page_size=500&page_token=p2',
            '/v2/datasets/spec_a/options?axis=provider&page_size=500',
            '/v2/datasets/spec_b/options?axis=recipient&page_size=500',
        ],
    );

    // A failed read is not kept.
    failNext = true;
    await assert.rejects(options('spec_c', 'place'));
    await options('spec_c', 'place');
    assert.equal(sent.length, 6);
    hook.unmount();
});

/** Fetch that answers nothing until its request is aborted, recording each. */
const hangingFetch = () => {
    const signals: AbortSignal[] = [];

    globalThis.fetch = ((_input: string | URL | Request, init?: RequestInit) => {
        signals.push(init!.signal!);

        return new Promise<Response>((_resolve, reject) => {
            init!.signal!.addEventListener('abort', () => reject(init!.signal!.reason));
        });
    }) as typeof fetch;

    return signals;
};

test('an options read is cancelled by a new run, a reset, a read of another page of its list, and leaving the page', async () => {
    const signals = hangingFetch();
    const hook = renderHook(() => useSearchRunV2());
    const quiet = (read: Promise<unknown>) => read.catch(() => {});

    // Another page of the same list takes the place of the read open on it;
    // another list is left alone.
    quiet(hook.result().options('spec_a', 'recipient'));
    quiet(hook.result().options('spec_a', 'provider'));
    quiet(hook.result().options('spec_a', 'recipient', 'p2'));
    assert.deepEqual(
        signals.map((signal) => signal.aborted),
        [true, false, false],
    );

    // A reset ends the rest.
    hook.result().reset();
    await hook.settle();
    assert.deepEqual(
        signals.map((signal) => signal.aborted),
        [true, true, true],
    );

    // So does a new run, and so does leaving the page.
    quiet(hook.result().options('spec_a', 'recipient'));
    hook.result().run('question');
    assert.equal(signals[3]!.aborted, true);
    // The run's own stream is signals[4].
    quiet(hook.result().options('spec_b', 'recipient'));
    hook.unmount();
    assert.equal(signals[5]!.aborted, true);
});

test('options and its picker keep a page only while it is whole, and only for the run that read it', async () => {
    let cut = true;
    const sent = scriptFetch(() =>
        json(
            cut
                ? { items: [], partial: true }
                : {
                      items: [{ kind: 'entity', id: 'country/KEN', label: 'Kenya', edits: [] }],
                      partial: false,
                  },
        ),
    );
    const hook = renderHook(() => {
        const run = useSearchRunV2();
        return {
            run,
            picker: useOptionPicker({ options: run.options, dataset: 'spec_a', role: 'recipient' }),
        };
    });
    const first = hook.result().run.options;

    // A page cut short (no-store) shows, and opening the picker again reads
    // it again; a whole one is kept, and opening again reads nothing.
    hook.result().picker.load();
    await hook.settle();
    assert.equal(hook.result().picker.phase, 'ready');
    assert.deepEqual(hook.result().picker.items, []);
    cut = false;
    hook.result().picker.load();
    await hook.settle();
    assert.equal(hook.result().picker.items.length, 1);
    hook.result().picker.load();
    await hook.settle();
    assert.equal((await first('spec_a', 'recipient')).complete, true);
    assert.equal(sent.length, 2);

    // A reset starts a fresh set of reads, under a new options function.
    hook.result().run.reset();
    await hook.settle();
    const second = hook.result().run.options;

    assert.notEqual(second, first);
    await second('spec_a', 'recipient');
    assert.equal(sent.length, 3);
    hook.unmount();
});

// ---------------------------------------------------------------------------
// Role pickers
// ---------------------------------------------------------------------------

const aid = generatedAnswer('served-options.servedAid.json');
const aidPart = aid.parts[0]!;
const AID_DATASET = aidPart.status === 'definite' ? aidPart.dataset.id : '';
const recipientToken = (aidPart.tokens ?? []).find((token) => pickerRole(token) === 'recipient');

// Route 7 gives an unbound entity option an `add` edit; the picker posts it as given.
const KENYA = {
    kind: 'entity' as const,
    id: 'country/KEN',
    label: 'Kenya',
    coverage: { from: 1990, to: 2023 },
    rows: 34,
    edits: [
        {
            label: 'Add Kenya',
            change: 'add' as const,
            edit: { base: AID_DATASET, set: { roles: { recipient: ['country/KEN'] } } },
        },
    ],
};
const UGANDA = { kind: 'entity' as const, id: 'country/UGA', label: 'Uganda', edits: [] };

/** Route 7 for every options read: page 1 then page 2 for `recipient`, one
 *  page for any other role; `fail` answers the next read 503. */
const scriptOptions = (extra: (request: Sent) => Response | null = () => null) => {
    const script = { fail: false };
    const sent = scriptFetch((request) => {
        if (request.url.pathname.endsWith('/options')) {
            if (script.fail) {
                script.fail = false;
                return json(
                    problemBody(503, 'upstream_unavailable', {
                        detail: 'The graph did not answer.',
                    }),
                    503,
                );
            }
            const page: OptionPage =
                request.url.searchParams.get('page_token') === 'p2'
                    ? { items: [UGANDA], partial: false }
                    : request.url.searchParams.get('axis') === 'recipient'
                      ? {
                            items: [
                                {
                                    kind: 'entity',
                                    id: 'country/GTM',
                                    label: 'Guatemala',
                                    edits: [],
                                },
                                KENYA,
                            ],
                            partial: false,
                            next_page_token: 'p2',
                        }
                      : { items: [KENYA], partial: false };
            assertSchema('OptionPage', page);
            return json(page);
        }
        const response = extra(request);
        assert.ok(response, `unscripted ${request.method} ${request.url.pathname}`);
        return response;
    });
    const reads = () =>
        sent
            .filter((r) => r.url.pathname.endsWith('/options'))
            .map((r) => `${r.url.pathname}${r.url.search}`);
    return { sent, reads, script };
};

const renderPickers = () =>
    renderHook(() => {
        const run = useSearchRunV2();
        return {
            run,
            recipient: useOptionPicker({
                options: run.options,
                dataset: AID_DATASET,
                role: 'recipient',
            }),
            // A second picker on the same role reads through the same cache.
            recipientAgain: useOptionPicker({
                options: run.options,
                dataset: AID_DATASET,
                role: 'recipient',
            }),
            place: useOptionPicker({ options: run.options, dataset: AID_DATASET, role: 'place' }),
        };
    });

test('the answer names a recipient token a picker binds', () => {
    assert.ok(recipientToken?.node, 'servedAid has no recipient token with a node');
    assert.ok(AID_DATASET);
});

test('a picker reads nothing until its menu opens', async () => {
    const { reads } = scriptOptions();
    const hook = renderPickers();

    await hook.settle();
    assert.deepEqual(reads(), []);
    assert.equal(hook.result().recipient.phase, 'idle');
    assert.equal(hook.result().recipient.next, null);
    hook.unmount();
});

test('a picker reads each role and page once, and More appends the next page', async () => {
    const { reads } = scriptOptions();
    const hook = renderPickers();
    const base = `/v2/datasets/${AID_DATASET}/options`;

    hook.result().recipient.load();
    assert.equal(hook.result().recipient.phase, 'idle');
    await hook.settle();
    assert.equal(hook.result().recipient.phase, 'ready');
    assert.deepEqual(
        hook.result().recipient.items.map((item) => item.id),
        ['country/GTM', 'country/KEN'],
    );
    assert.equal(hook.result().recipient.next, 'p2');

    // Opening again, or another picker on the same role, reads nothing.
    hook.result().recipient.load();
    hook.result().recipientAgain.load();
    await hook.settle();
    assert.equal(hook.result().recipientAgain.items.length, 2);

    hook.result().recipient.more();
    await hook.settle();
    assert.deepEqual(
        hook.result().recipient.items.map((item) => item.id),
        ['country/GTM', 'country/KEN', 'country/UGA'],
    );
    assert.equal(hook.result().recipient.next, null);
    // The last page has no More.
    hook.result().recipient.more();
    hook.result().place.load();
    await hook.settle();

    assert.deepEqual(reads(), [
        `${base}?axis=recipient&page_size=500`,
        `${base}?axis=recipient&page_size=500&page_token=p2`,
        `${base}?axis=place&page_size=500`,
    ]);
    hook.unmount();
});

test('readAll reads every page left, so a filter finds an option past the first', async () => {
    const pages: Record<string, OptionPage> = {
        '': {
            items: [{ kind: 'entity', id: 'country/GTM', label: 'Guatemala', edits: [] }, KENYA],
            partial: false,
            next_page_token: 'p2',
        },
        p2: {
            items: [{ kind: 'entity', id: 'country/TZA', label: 'Tanzania', edits: [] }],
            partial: false,
            next_page_token: 'p3',
        },
        p3: { items: [UGANDA], partial: false },
    };
    const sent = scriptFetch((request) => {
        const page = pages[request.url.searchParams.get('page_token') ?? ''];
        assert.ok(page, `unscripted ${request.url.search}`);
        return json(page);
    });
    const hook = renderPickers();

    hook.result().recipient.load();
    await hook.settle();
    assert.ok(!hook.result().recipient.items.some((item) => item.label === 'Uganda'));

    hook.result().recipient.readAll();
    await Promise.resolve();
    assert.equal(hook.result().recipient.loadingMore, true);
    // A second call while the walk runs reads nothing more.
    hook.result().recipient.readAll();
    await hook.settle();
    await hook.settle();

    assert.deepEqual(
        hook.result().recipient.items.map((item) => item.id),
        ['country/GTM', 'country/KEN', 'country/TZA', 'country/UGA'],
    );
    assert.equal(hook.result().recipient.next, null);
    assert.equal(hook.result().recipient.loadingMore, false);
    assert.deepEqual(
        sent.map((request) => request.url.searchParams.get('page_token')),
        [null, 'p2', 'p3'],
    );
    hook.unmount();
});

test('a pick posts route 5 the edit that binds the role to that option', async () => {
    const stored = 'spec_0123456789abcdef0123456789abcdef';
    const { sent } = scriptOptions((request) => {
        if (request.method === 'POST' && request.url.pathname === '/v2/datasets') {
            return json({ id: stored, sentence: 'Edited.' }, 201, {
                location: `/v2/datasets/${stored}`,
            });
        }
        if (request.url.pathname === '/v2/search/resolve') {
            const body = answerEvents(single).map(sseFrame).join('');
            return new Response(body, { headers: { 'content-type': 'text/event-stream' } });
        }
        return versionPath(request);
    });
    const hook = renderPickers();

    hook.result().recipient.load();
    await hook.settle();

    const rows = pickerOptions(
        'recipient',
        hook.result().recipient.items,
        pickerCurrent(aidPart, 'recipient', recipientToken!),
    );
    // The option the part reads now is first, checked, and posts nothing.
    assert.equal(rows[0]?.key, 'recipient:country/GTM');
    assert.equal(rows[0]?.current, true);
    assert.equal(rows[0]?.action, null);
    assert.equal(rows[1]?.meta, '1990–2023 · 34 rows');
    // An option route 7 gives no edit offers no pick.
    assert.equal(rows.find((row) => row.key === 'recipient:country/UGA')?.action ?? null, null);

    const action = rows[1]?.action;
    assert.ok(action?.kind === 'edit');
    hook.result().run.edit(0, action.edit);
    await hook.settle();

    const route5 = sent.find((r) => r.method === 'POST' && r.url.pathname === '/v2/datasets');
    assert.deepEqual(route5?.body, {
        base: AID_DATASET,
        set: { roles: { recipient: ['country/KEN'] } },
    });
    assertSchema('Edit', route5?.body);
    assertSchema('DatasetCreateRequest', route5?.body);
    const route4 = sent.filter((r) => r.url.pathname === '/v2/search/resolve')[0];
    assert.deepEqual(route4?.body, { base: stored });
    hook.unmount();
});

test('a refusal that stands is read once and keeps its reason', async (t) => {
    const cases: [string, { from: number; to: number }[]][] = [
        [
            'Kenyan shillings have no exchange rate for 2025. 1980 to 2024 work.',
            [{ from: 1980, to: 2024 }],
        ],
        ['Kenyan shillings have no exchange rate for 2025, and no base year works.', []],
    ];

    for (const [detail, base_years] of cases) {
        await t.test(
            base_years.length ? 'base years that work' : 'no base year works',
            async () => {
                const sent = scriptFetch(() =>
                    json(
                        problemBody(422, 'rate_coverage_gap', {
                            action: 'stop',
                            cause: 'rate_missing',
                            detail,
                            params: { base_years },
                        }),
                        422,
                    ),
                );
                const phases: string[] = [];
                const hook = renderHook(() => {
                    const picker = useOptionPicker({
                        options: useSearchRunV2().options,
                        dataset: AID_DATASET,
                        role: CURRENCY_ROLE,
                    });

                    if (phases.at(-1) !== picker.phase) phases.push(picker.phase);

                    return picker;
                });

                for (let opened = 0; opened < 3; opened += 1) {
                    hook.result().load();
                    await hook.settle();

                    const { phase, failure, items } = hook.result();

                    assert.equal(phase, 'failed');
                    assert.deepEqual(items, []);
                    assert.ok(failure?.kind === 'problem' && isFinal(failure));
                    assert.equal(failure.problem.detail, detail);
                }

                // Opened again, the menu shows the reason at once.
                assert.deepEqual(phases, ['idle', 'loading', 'failed']);
                assert.equal(sent.length, 1);
                hook.unmount();
            },
        );
    }
});

test('a failed read shows the problem, and opening again reads again', async () => {
    const { reads, script } = scriptOptions();
    const hook = renderPickers();

    script.fail = true;
    hook.result().recipient.load();
    await hook.settle();
    assert.equal(hook.result().recipient.phase, 'failed');
    const failure = hook.result().recipient.failure;
    assert.ok(failure?.kind === 'problem');
    assert.equal(failure.problem.code, 'upstream_unavailable');
    assert.equal(failure.problem.detail, 'The graph did not answer.');

    hook.result().recipient.load();
    await hook.settle();
    assert.equal(hook.result().recipient.phase, 'ready');
    assert.equal(hook.result().recipient.failure, null);

    // A failed More keeps the loaded options and shows the problem.
    script.fail = true;
    hook.result().recipient.more();
    await hook.settle();
    assert.equal(hook.result().recipient.phase, 'ready');
    assert.equal(hook.result().recipient.items.length, 2);
    assert.equal(hook.result().recipient.next, 'p2');
    assert.ok(hook.result().recipient.failure?.kind === 'problem');
    assert.equal(reads().length, 3);
    hook.unmount();
});

test("a constraint slot's picker lists route 7's recorded codes and posts the picked item's edit as written", async () => {
    const base = recordedAnswer('base');
    const health = recordedAnswer('health');
    const part = base.parts[0]!;
    assert.ok(part.status === 'definite');
    const slot = (part.tokens ?? []).find((token) => token.kind === 'slot');
    assert.ok(slot, 'the recorded answer has no slot token');
    const role = pickerRole(slot);
    assert.equal(role, 'crsPurpose');

    const stored = recordedExchanges.healthStored!;
    const posted: string[] = [];
    const sent = scriptFetch((request, init) => {
        const { pathname } = request.url;
        if (pathname === `/v2/datasets/${part.dataset.id}/options`) {
            return json(recordedOptions('basePurpose'));
        }
        if (request.method === 'POST' && pathname === '/v2/datasets') {
            posted.push(String(init?.body));
            // The recording keeps the body and status; route 5 names the stored dataset in Location.
            return json(stored.response, stored.status, {
                location: `/v2/datasets/${(stored.response as { id: string }).id}`,
            });
        }
        if (pathname === '/v2/search/resolve') {
            const answer = (request.body as { base?: string }).base ? health : base;
            return new Response(answerEvents(answer).map(sseFrame).join(''), {
                headers: { 'content-type': 'text/event-stream' },
            });
        }
        assert.fail(`unscripted ${request.method} ${pathname}`);
    });
    const hook = renderHook(() => {
        const run = useSearchRunV2();
        return {
            run,
            slot: useOptionPicker({ options: run.options, dataset: part.dataset.id, role }),
        };
    });

    hook.result().run.run('health aid from the United States to Kenya');
    await hook.settle();
    hook.result().slot.load();
    await hook.settle();
    assert.ok(
        sent.some(
            (r) =>
                `${r.url.pathname}${r.url.search}` ===
                `/v2/datasets/${part.dataset.id}/options?axis=crsPurpose&page_size=500`,
        ),
    );

    // Each code shows its rows and its parent, and every one route 7 gives an
    // edit is enabled; the part's set of two codes is no single code, so none
    // is current.
    const rows = pickerOptions(
        role,
        hook.result().slot.items,
        pickerCurrent(part, role, slot),
        partLabels(part),
    );
    assert.deepEqual(
        rows.map((row) => [row.label, row.meta, row.detail, row.action !== null]),
        [
            ['social infrastructure and services', '12 rows', null, true],
            ['health', '6 rows', 'Within social infrastructure and services', true],
            [
                'population policy, programme, and reproductive health',
                '6 rows',
                'Within social infrastructure and services',
                true,
            ],
        ],
    );

    // Picking health posts route 7's edit for it byte for byte, then shows
    // route 4's answer for the dataset route 5 stored.
    const action = rows[1]?.action;
    assert.ok(action?.kind === 'edit');
    hook.result().run.edit(0, action.edit);
    await hook.settle();

    assert.deepEqual(posted, [JSON.stringify(stored.body)]);
    const described = sent.filter((r) => r.url.pathname === '/v2/search/resolve').at(-1);
    assert.deepEqual(described?.body, { base: (stored.response as { id: string }).id });
    assert.equal(hook.result().run.actions[0]?.phase, 'answered');
    assert.deepEqual(hook.result().run.parts[0], { index: 0, part: health.parts[0] });
    hook.unmount();
});

test("a slot code's parent outside route 7's page is named by the part's own name for it", () => {
    const health = recordedAnswer('health');
    const part = health.parts[0]!;
    assert.ok(part.status === 'definite');
    const slot = (part.tokens ?? []).find((token) => token.kind === 'slot');
    assert.ok(slot);

    const rows = pickerOptions(
        'crsPurpose',
        recordedOptions('healthPurpose').items,
        pickerCurrent(part, 'crsPurpose', slot),
        partLabels(part),
    );

    const social = recordedOptions('healthPurpose').items[1];
    assert.ok(social && isKnownOption(social) && social.kind === 'slot');
    assert.deepEqual(
        rows.map((row) => [
            row.label,
            row.detail,
            row.action?.kind === 'edit' ? row.action.edit : null,
        ]),
        [
            ['general health', 'Within health', recordedExchanges.generalHealthStored!.body],
            ['social infrastructure and services', null, social.edits[0]?.edit],
        ],
    );
});

test("a slot code's parent named only by the part's token is shown", () => {
    const health = recordedAnswer('health');
    const part = health.parts[0]!;
    assert.ok(part.status === 'definite');
    const slot = (part.tokens ?? []).find((token) => token.kind === 'slot');
    assert.ok(slot?.node);
    const unnamed = { ...part, names: (part.names ?? []).filter(({ kind }) => kind !== 'slot') };

    const rows = pickerOptions(
        'crsPurpose',
        recordedOptions('healthPurpose').items,
        pickerCurrent(unnamed, 'crsPurpose', slot),
        partLabels(unnamed, slot),
    );

    assert.equal(rows.find((row) => row.label === 'general health')?.detail, 'Within health');
});

test("a unit token's picker lists route 7's currencies and base years and posts their edits as given", async () => {
    const unitAid = generatedAnswer('unit-conversion.unitAid.json');
    const part = unitAid.parts[0]!;
    assert.ok(part.status === 'definite');
    assert.ok((part.tokens ?? []).some((token) => token.kind === 'unit'));
    const base = part.dataset.id;
    const unitEdit = (unit: Record<string, unknown>) => ({ base, set: { unit } });

    // Route 7 axis=currency: US dollars at current prices is the unit in
    // force, so it carries no edit; the quetzal is the recipient's currency.
    const currencies: OptionPage = {
        partial: false,
        items: [
            {
                kind: 'currency',
                id: 'USD',
                label: 'US dollars',
                current: { coverage: { from: 1990, to: 2024 }, active: true },
                constant: {
                    coverage: { from: 1990, to: 2024 },
                    active: false,
                    base_years: [{ from: 2024, to: 2024 }],
                    base_year: 2024,
                },
                edits: [
                    {
                        label: 'Constant 2024 US dollars',
                        change: 'set',
                        prices: 'constant',
                        edit: unitEdit({ currency: 'USD', prices: 'constant', base_year: 2024 }),
                    },
                ],
            },
            {
                kind: 'currency',
                id: 'GTQ',
                label: 'Guatemalan quetzales',
                roles: ['recipient'],
                current: {
                    coverage: { from: 1990, to: 2024 },
                    active: false,
                },
                constant: {
                    coverage: { from: 1990, to: 2020 },
                    active: false,
                    years_without_rate: [
                        { from: 2021, to: 2021 },
                        { from: 2024, to: 2024 },
                    ],
                    base_years: [
                        { from: 2015, to: 2022 },
                        { from: 2024, to: 2024 },
                    ],
                    base_year: 2024,
                },
                edits: [
                    {
                        label: 'Current Guatemalan quetzales',
                        change: 'set',
                        prices: 'current',
                        edit: unitEdit({ currency: 'GTQ', prices: 'current' }),
                    },
                    {
                        label: 'Constant 2024 Guatemalan quetzales',
                        change: 'set',
                        prices: 'constant',
                        edit: unitEdit({ currency: 'GTQ', prices: 'constant', base_year: 2024 }),
                    },
                ],
            },
        ],
    };
    const years: OptionPage = {
        partial: false,
        items: [2015, 2016].map((year) => ({
            kind: 'base_year' as const,
            id: String(year),
            label: String(year),
            active: year === 2016,
            edits:
                year === 2016
                    ? []
                    : [
                          {
                              label: String(year),
                              change: 'set' as const,
                              prices: 'constant' as const,
                              edit: unitEdit({
                                  currency: 'GTQ',
                                  prices: 'constant',
                                  base_year: year,
                              }),
                          },
                      ],
        })),
    };
    assertSchema('OptionPage', currencies);
    assertSchema('OptionPage', years);
    const sent = scriptFetch((request) => {
        if (request.url.pathname.endsWith('/options')) {
            return json(
                request.url.searchParams.get('axis') === BASE_YEAR_ROLE ? years : currencies,
            );
        }
        if (request.method === 'POST' && request.url.pathname === '/v2/datasets') {
            return json({ id: 'spec_0123456789abcdef0123456789abcdef' }, 201, {
                location: '/v2/datasets/spec_0123456789abcdef0123456789abcdef',
            });
        }
        if (request.url.pathname === '/v2/search/resolve') {
            return new Response(answerEvents(single).map(sseFrame).join(''), {
                headers: { 'content-type': 'text/event-stream' },
            });
        }
        assert.fail(`unscripted ${request.method} ${request.url.pathname}`);
    });
    const hook = renderHook(() => {
        const run = useSearchRunV2();
        return {
            run,
            currency: useOptionPicker({ options: run.options, dataset: base, role: CURRENCY_ROLE }),
            years: useOptionPicker({
                options: run.options,
                dataset: base,
                role: BASE_YEAR_ROLE,
                currency: 'GTQ',
            }),
        };
    });

    hook.result().currency.load();
    await hook.settle();

    // The unit in force leads and posts nothing; the picker opens on its basis.
    assert.equal(activePrices(hook.result().currency.items), 'current');
    const current = currencyRows(hook.result().currency.items, 'current');
    assert.deepEqual(
        current.map((row) => [row.code, row.label, row.meta, row.active, row.action !== null]),
        [
            ['USD', 'US dollars', '1990–2024', true, false],
            ['GTQ', "Recipient's currency: Guatemalan quetzales", '1990–2024', false, true],
        ],
    );
    const constant = currencyRows(hook.result().currency.items, 'constant');
    assert.deepEqual(
        constant.map((row) => [row.code, row.meta, row.otherYears, row.baseYears, row.detail]),
        [
            [
                'GTQ',
                '2024 prices · 1990–2020',
                true,
                '2015 to 2022, and 2024',
                'No exchange rate for 2021 and 2024, so this shows 1990 to 2020',
            ],
            ['USD', '2024 prices · 1990–2024', false, null, null],
        ],
    );

    // Another base year reads that currency's base years.
    hook.result().years.load();
    await hook.settle();
    const yearItems = hook.result().years.items;
    const yearRows = pickerOptions(BASE_YEAR_ROLE, yearItems, activeBaseYears(yearItems));
    assert.deepEqual(
        yearRows.map((row) => [row.label, row.current, row.action !== null]),
        [
            ['2016', true, false],
            ['2015', false, true],
        ],
    );

    for (const action of [current[1]?.action, constant[0]?.action, yearRows[1]?.action]) {
        assert.ok(action?.kind === 'edit');
        hook.result().run.edit(0, action.edit);
        await hook.settle();
    }

    assert.deepEqual(
        sent
            .map((r) => `${r.method} ${r.url.pathname}${r.url.search}`)
            .filter((r) => r.includes('/options')),
        [
            `GET /v2/datasets/${base}/options?axis=currency&page_size=500`,
            `GET /v2/datasets/${base}/options?axis=base_year&page_size=500&currency=GTQ`,
        ],
    );
    const posted = sent.filter((r) => r.method === 'POST' && r.url.pathname === '/v2/datasets');
    assert.deepEqual(
        posted.map((r) => r.body),
        [
            unitEdit({ currency: 'GTQ', prices: 'current' }),
            unitEdit({ currency: 'GTQ', prices: 'constant', base_year: 2024 }),
            unitEdit({ currency: 'GTQ', prices: 'constant', base_year: 2015 }),
        ],
    );
    for (const { body } of posted) assertSchema('Edit', body);
    hook.unmount();
});
