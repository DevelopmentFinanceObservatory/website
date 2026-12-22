/**
 * `useDataSearchV2`, the search page's v2 logic under DataSearchV2, driven
 * through hookRuntime.ts against a scripted `fetch` that answers route 4
 * with the stream fixtures: the usage events of a mixed, a declined, a
 * failed and a candidates answer, a candidate pick as an edit post, a
 * retry of the failed run's request, a declined callout's changes, and the
 * Studio route's handoff with the trace id of `accepted`.
 */
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { after, afterEach, before, test } from 'node:test';

import { build } from 'esbuild';

import type { renderHook as RenderHook } from '../../../studio/test/hookRuntime.ts';
import type { Seed } from '../../../studio/wire.ts';
import type { Answer, AnswerEvent, PartDefinite, Route } from '../types.ts';
import type {
    editedQuestion as EditedQuestion,
    useDataSearchV2 as UseDataSearchV2,
} from '../useDataSearchV2.ts';
import {
    answerEvents,
    generatedAnswer,
    sseFrame,
    streamFixtures,
    TRACE_ID,
} from './fixtures/streams.ts';
import { apisHeaders, versionFacts } from '../../../test/contractBodies.ts';

const REPO = join(import.meta.dirname, '../../../../..');

let out: string;
let useDataSearchV2: typeof UseDataSearchV2;
let editedQuestion: typeof EditedQuestion;
let renderHook: typeof RenderHook;

before(async () => {
    out = await mkdtemp(join(tmpdir(), 'use-data-search-v2-'));

    const file = join(out, 'useDataSearchV2.mjs');

    await build({
        stdin: {
            contents: [
                "export { editedQuestion, useDataSearchV2 } from './src/lib/search/v2/useDataSearchV2.ts';",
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

    ({ editedQuestion, useDataSearchV2, renderHook } = await import(pathToFileURL(file).href));
});

after(async () => {
    await rm(out, { recursive: true, force: true });
});

const realFetch = globalThis.fetch;

afterEach(() => {
    globalThis.fetch = realFetch;
});

const json = (body: unknown) =>
    new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });

const VERSION = 'cv_0123456789abcdef0123456789abcdef';

/** Route 4 answers each request with `transcriptFor(body)`; the version
 *  path and its rows answer for any dataset. */
const scriptFetch = (transcriptFor: (body: Record<string, unknown>) => BodyInit) => {
    const bodies: Record<string, unknown>[] = [];

    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) =>
        apisHeaders(
            init?.method ?? 'GET',
            String(input),
            await (async (): Promise<Response> => {
                const url = new URL(String(input), 'https://site.test');

                if (url.pathname === '/v2/search/resolve') {
                    const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
                    bodies.push(body);

                    return new Response(transcriptFor(body), {
                        headers: { 'content-type': 'text/event-stream' },
                    });
                }

                const versions = /^\/v2\/datasets\/([^/]+)\/versions$/.exec(url.pathname);

                if (versions) {
                    return json(
                        versionFacts({ id: VERSION, dataset: decodeURIComponent(versions[1]!) }),
                    );
                }

                if (url.pathname.endsWith('/data')) return json({ items: [] });

                throw new Error(`unscripted ${url.pathname}`);
            })(),
        )) as typeof fetch;

    return bodies;
};

const transcript = (events: AnswerEvent[]) => events.map(sseFrame).join('');

type Event = { name: string; props: Record<string, unknown> };

const mount = ({ studioRouting = false, studioSeed = true, storage = true } = {}) => {
    const events: Event[] = [];
    const navigated: string[] = [];
    const stored: Seed[][] = [];
    let id = 0;
    const hook = renderHook(() =>
        useDataSearchV2({
            studioRouting,
            studioSeed,
            guestOutOfPrompts: false,
            navigate: (href) => navigated.push(href),
            track: (name, props) => events.push({ name, props }),
            page: () => '/data',
            newId: () => `search-${++id}`,
            storeSeeds: (seeds) => {
                stored.push(seeds);

                return storage ? `seeds-${stored.length}` : null;
            },
        }),
    );

    return { hook, events, navigated, stored };
};

const named = (events: Event[], name: string) => events.filter((event) => event.name === name);

test('a mixed answer settles as search.query naming its definite and refused parts', async () => {
    const mixed = generatedAnswer('two-part-ambiguous.twoPartAmbiguous.json');
    scriptFetch(() => streamFixtures.mixed.transcript);
    const { hook, events } = mount();

    hook.result().submit('population and ODA to Congo', 'typed', { routingOff: false });
    await hook.settle();

    assert.equal(hook.result().phase, 'answered');
    assert.equal(hook.result().parts.length, mixed.parts.length);

    const [query] = named(events, 'search.query');
    assert.ok(query);
    assert.equal(query.props.searchId, 'search-1');
    assert.equal(query.props.post, 0);
    assert.equal(query.props.traceId, TRACE_ID);
    assert.equal(query.props.outcome, 'mixed');
    assert.deepEqual(
        query.props.specIds,
        mixed.parts.flatMap((part) => (part.status === 'definite' ? [part.dataset.id] : [])),
    );
    assert.deepEqual(
        (query.props.refused as { status: string; reason: string | null }[]).map(
            ({ status, reason }) => [status, reason],
        ),
        mixed.parts.flatMap((part) =>
            'refusal' in part ? [[part.status, part.refusal.code]] : [],
        ),
    );
    assert.equal(events.length, 1);
    hook.unmount();
});

test('a declined answer settles as search.empty with its refusal code', async () => {
    const declined = generatedAnswer('declined-out-of-scope.declinedOutOfScope.json');
    scriptFetch(() => streamFixtures.declined.transcript);
    const { hook, events } = mount();

    hook.result().submit(declined.question, 'typed', { routingOff: false });
    await hook.settle();

    assert.equal(hook.result().answer?.status, 'declined');
    const [empty] = named(events, 'search.empty');
    assert.ok(empty);
    assert.equal(empty.props.kind, 'declined');
    assert.equal(empty.props.reason, declined.refusal?.code);
    hook.unmount();
});

test('an error event fails the run and sends search.error with the problem code', async () => {
    const { problem } = streamFixtures.errorAfterOnePart.ends;
    scriptFetch(() => streamFixtures.errorAfterOnePart.transcript);
    const { hook, events } = mount();

    hook.result().submit('ODA to Kenya and Uganda', 'typed', { routingOff: false });
    await hook.settle();

    assert.equal(hook.result().phase, 'failed');
    const [error] = named(events, 'search.error');
    assert.ok(error);
    assert.equal(error.props.error, problem.code);
    assert.equal(error.props.status, problem.status);
    assert.equal(named(events, 'search.query').length + named(events, 'search.empty').length, 0);
    hook.unmount();
});

test('a candidate pick records pick_reading, asks for its dataset, and settles as search.edit', async () => {
    const candidates = generatedAnswer('multi-candidate.multiCandidate.json');
    const single = generatedAnswer('definite-single.definiteSingle.json');
    const bodies = scriptFetch((body) =>
        transcript(answerEvents('base' in body ? single : candidates)),
    );
    const { hook, events } = mount();

    hook.result().submit(candidates.question, 'typed', { routingOff: false });
    await hook.settle();

    const [shown] = hook.result().parts;
    assert.equal(shown?.part.status, 'candidates');
    const part = shown!.part;
    assert.ok(part.status === 'candidates');
    const picked = part.candidates[1]!.dataset.id;

    hook.result().pickReading(shown!.index, {
        key: `dataset:${picked}`,
        label: picked,
        reason: null,
        withdrawn: false,
        action: { kind: 'dataset', dataset: picked },
    });
    await hook.settle();

    assert.deepEqual(bodies.at(-1), { base: picked });
    const [action] = named(events, 'search.action');
    assert.deepEqual(action?.props, {
        searchId: 'search-1',
        traceId: TRACE_ID,
        action: 'pick_reading',
        partIndex: shown!.index,
        specId: picked,
    });
    const [edit] = named(events, 'search.edit');
    assert.ok(edit);
    assert.equal(edit.props.post, 1);
    assert.equal(edit.props.editKind, 'pick');
    assert.equal(hook.result().edited, true);
    hook.unmount();
});

const routedAnswer = (route: Route): Answer => ({
    ...generatedAnswer('served-options.servedMulti.json'),
    route,
});

const routedEvents = (route: Route): AnswerEvent[] =>
    answerEvents(routedAnswer(route)).map((event) =>
        event.event === 'interpretation' ? { ...event, data: { ...event.data, route } } : event,
    );

test('a Studio offer hands the question over with the accepted trace id and the seeds', async () => {
    const route: Route = { mode: 'offer', probability: 0.7 };
    const bodies = scriptFetch(() => transcript(routedEvents(route)));
    const { hook, events, navigated, stored } = mount({ studioRouting: true });

    hook.result().submit('Explain ODA trends to Kenya', 'typed', { routingOff: false });
    await hook.settle();

    assert.deepEqual(bodies[0], { question: 'Explain ODA trends to Kenya', route: true });
    assert.equal(hook.result().move, 'offer');
    assert.deepEqual(hook.result().offerRoute, { route, traceId: TRACE_ID });

    hook.result().studioClick();

    const href = new URL(navigated[0]!, 'https://site.test');
    assert.equal(href.pathname, '/studio');
    assert.equal(href.searchParams.get('q'), 'Explain ODA trends to Kenya');
    assert.equal(href.searchParams.get('via'), 'route_offer');
    assert.equal(href.searchParams.get('trace'), TRACE_ID);
    assert.equal(href.searchParams.get('seed'), 'seeds-1');
    assert.deepEqual(stored, [
        routedAnswer(route).parts.map((part) => ({
            dataset: (part as PartDefinite).dataset,
            steps: [],
        })),
    ]);

    const [handoff] = named(events, 'search.studio_handoff');
    assert.equal(handoff?.props.trigger, 'offer');
    assert.equal(handoff?.props.probability, 0.7);
    assert.equal(handoff?.props.traceId, TRACE_ID);
    assert.equal(handoff?.props.seeds, 2);
    hook.unmount();
});

test('a Studio handoff whose seeds cannot be stored opens Studio on the question alone', async () => {
    const route: Route = { mode: 'offer', probability: 0.7 };
    scriptFetch(() => transcript(routedEvents(route)));
    const { hook, events, navigated } = mount({ studioRouting: true, storage: false });

    hook.result().submit('Explain ODA trends to Kenya', 'typed', { routingOff: false });
    await hook.settle();
    hook.result().studioClick();

    const href = new URL(navigated[0]!, 'https://site.test');
    assert.equal(href.searchParams.get('seed'), null);
    assert.equal(named(events, 'search.studio_handoff')[0]?.props.seeds, 0);
    hook.unmount();
});

test('with the Studio seed off the question asks without the route and no handoff opens', async () => {
    const bodies = scriptFetch(() =>
        transcript(answerEvents(generatedAnswer('served-options.servedMulti.json'))),
    );
    const { hook, events, navigated } = mount({ studioRouting: true, studioSeed: false });

    hook.result().submit('Explain ODA trends to Kenya', 'typed', { routingOff: false });
    await hook.settle();

    assert.equal('route' in bodies[0]!, false);
    assert.equal(hook.result().move, null);
    assert.equal(hook.result().offerRoute, null);

    hook.result().studioClick();
    hook.result().moveToStudio();

    assert.deepEqual(navigated, []);
    assert.deepEqual(named(events, 'search.studio_handoff'), []);
    hook.unmount();
});

test('a stay out of an automatic move asks again with the route off and keeps the offer', async () => {
    const route: Route = { mode: 'auto', probability: 0.9 };
    const bodies = scriptFetch((body) =>
        'route' in body
            ? transcript(routedEvents(route))
            : transcript(answerEvents(generatedAnswer('served-options.servedMulti.json'))),
    );
    const { hook, events } = mount({ studioRouting: true });

    hook.result().submit('Explain ODA trends to Kenya', 'typed', { routingOff: false });
    await hook.settle();
    assert.equal(hook.result().move, 'auto');

    hook.result().stay('button');
    await hook.settle();

    assert.deepEqual(bodies[1], { question: 'Explain ODA trends to Kenya' });
    assert.equal(hook.result().move, null);
    assert.equal(hook.result().offerRoute?.route.mode, 'auto');
    assert.deepEqual(named(events, 'search.route_stay')[0]?.props, {
        traceId: TRACE_ID,
        trigger: 'button',
    });
    assert.equal(named(events, 'search.query').at(-1)?.props.source, 'route_stay');
    hook.unmount();
});

test('an automatic move hands over once, with its probability and trace id, and a stay after it does nothing', async () => {
    const route: Route = { mode: 'auto', probability: 0.9 };
    const bodies = scriptFetch(() => transcript(routedEvents(route)));
    const { hook, events, navigated } = mount({ studioRouting: true });

    hook.result().submit('Explain ODA trends to Kenya', 'typed', { routingOff: false });
    await hook.settle();
    assert.equal(hook.result().move, 'auto');

    hook.result().moveToStudio();
    hook.result().moveToStudio();
    assert.equal(hook.result().stay('escape'), false);
    await hook.settle();

    assert.equal(navigated.length, 1);
    const href = new URL(navigated[0]!, 'https://site.test');
    assert.equal(href.searchParams.get('via'), 'route_auto');
    assert.equal(href.searchParams.get('trace'), TRACE_ID);
    const handoffs = named(events, 'search.studio_handoff');
    assert.equal(handoffs.length, 1);
    assert.equal(handoffs[0]?.props.trigger, 'auto');
    assert.equal(handoffs[0]?.props.probability, 0.9);
    assert.equal(handoffs[0]?.props.traceId, TRACE_ID);
    assert.equal(named(events, 'search.route_stay').length, 0);
    assert.equal(bodies.length, 1);
    hook.unmount();
});

test('a retry sends the failed run its own request again', async () => {
    const bodies = scriptFetch(() => streamFixtures.errorAfterOnePart.transcript);
    const { hook, events } = mount();

    hook.result().submit('ODA to Kenya', 'typed', { routingOff: false });
    await hook.settle();
    hook.result().act(0, { kind: 'ask', request: { base: 'spec_refined' } }, 'pick');
    await hook.settle();
    assert.equal(hook.result().phase, 'failed');

    hook.result().retry();
    await hook.settle();

    assert.deepEqual(bodies.at(-1), { base: 'spec_refined' });
    assert.equal(named(events, 'search.error').at(-1)?.props.source, 'retry');
    hook.unmount();
});

test("a declined answer's callout offers its asks and no edits", async () => {
    const declined = generatedAnswer('declined-out-of-scope.declinedOutOfScope.json');
    const ask = { question: 'ODA to Kenya' };
    const answer: Answer = {
        ...declined,
        refusal: {
            ...declined.refusal!,
            alternatives: [
                { relation: 'edit', label: 'Kenya', edit: { base: 'spec_kenya' } },
                { relation: 'edit', label: 'ODA to Kenya', ask },
            ],
        },
    };
    scriptFetch(() => transcript(answerEvents(answer)));
    const { hook } = mount();

    hook.result().submit(declined.question, 'typed', { routingOff: false });
    await hook.settle();

    assert.deepEqual(
        hook.result().declined?.changes.map((entry) => entry.action),
        [{ kind: 'ask', request: ask }],
    );
    hook.unmount();
});

test("an edited answer's question for Studio is each definite part's sentence and the other parts' questions", () => {
    const mixed = generatedAnswer('two-part-ambiguous.twoPartAmbiguous.json');
    const [definite, noData] = mixed.parts;

    assert.ok(definite?.status === 'definite' && noData?.status === 'no_data');
    assert.equal(editedQuestion(mixed.parts), `${definite.sentence}; ${noData.question}`);
});

test('choosing a place on one part asks for that part alone and keeps every other part', async () => {
    const mixed = generatedAnswer('two-part-ambiguous.twoPartAmbiguous.json');
    const chosen = generatedAnswer('definite-single.definiteSingle.json');
    const bodies = scriptFetch((body) =>
        'parts' in body ? transcript(answerEvents(chosen)) : streamFixtures.mixed.transcript,
    );
    const { hook, events } = mount();

    hook.result().submit(mixed.question, 'typed', { routingOff: false });
    await hook.settle();

    const ambiguous = mixed.parts[1]!;
    assert.ok('refusal' in ambiguous);
    const congo = ambiguous.refusal.alternatives?.find(
        (alternative) => alternative.label === 'Congo [Republic]',
    );
    assert.ok(congo && 'ask' in congo && congo.ask);

    hook.result().act(1, { kind: 'ask', request: congo.ask }, 'pick');
    await hook.settle();

    assert.deepEqual(bodies.at(-1), congo.ask);
    assert.equal(hook.result().phase, 'answered');
    assert.deepEqual(
        hook.result().parts.map(({ index, part }) => [index, part]),
        [
            [0, mixed.parts[0]],
            [1, chosen.parts[0]],
        ],
    );
    assert.equal(hook.result().edited, true);
    // The choice is an edit of the same search, not a new one.
    assert.equal(named(events, 'search.query').length, 1);
    assert.equal(named(events, 'search.edit').at(-1)?.props.post, 1);
    hook.unmount();
});

test("a declined answer's ask, which has no part to change, asks a new answer", async () => {
    const chosen = generatedAnswer('definite-single.definiteSingle.json');
    const bodies = scriptFetch((body) =>
        'base' in body ? transcript(answerEvents(chosen)) : streamFixtures.declined.transcript,
    );
    const { hook } = mount();

    hook.result().submit('weather in Paris', 'typed', { routingOff: false });
    await hook.settle();
    assert.equal(hook.result().parts.length, 0);

    hook.result().act(0, { kind: 'ask', request: { base: 'spec_a' } }, 'dataset');
    await hook.settle();

    assert.deepEqual(bodies.at(-1), { base: 'spec_a' });
    assert.deepEqual(hook.result().answer, chosen);
    assert.equal(hook.result().edited, false);
    hook.unmount();
});

test('an automatic move starts at interpretation, before any part arrives', async () => {
    const route: Route = { mode: 'auto', probability: 0.9 };
    const [accepted, interpretation] = routedEvents(route);
    // Route 4 sends `accepted` and `interpretation`, then holds every part.
    scriptFetch(
        () =>
            new ReadableStream<Uint8Array>({
                start(controller) {
                    controller.enqueue(
                        new TextEncoder().encode(transcript([accepted!, interpretation!])),
                    );
                },
            }),
    );
    const { hook, navigated } = mount({ studioRouting: true });

    hook.result().submit('Explain ODA trends to Kenya', 'typed', { routingOff: false });
    await hook.settle();

    assert.equal(hook.result().phase, 'interpreted');
    assert.equal(hook.result().parts.length, 0);
    assert.equal(hook.result().autoMove, true);

    hook.result().moveToStudio();
    assert.equal(new URL(navigated[0]!, 'https://site.test').searchParams.get('via'), 'route_auto');
    hook.unmount();
});
