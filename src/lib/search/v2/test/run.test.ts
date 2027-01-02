/**
 * run.ts: the run reducer over every stream fixture in fixtures/streams.ts,
 * the Studio route read from `interpretation` before any part, how an
 * action's part shows in place, and the requests each action sends, checked
 * against the contract's schemas.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { apisReplies } from '../../../test/contractBodies.ts';
import { contractExempt } from '../../../test/contractReplies.ts';
import {
    DatasetsRequestError,
    optionsHref,
    postEdit,
    readOptions,
    readRows,
    rowsHref,
} from '../datasets.ts';
import {
    askChangesPart,
    canRetry,
    canRetryPreview,
    datasetRequest,
    definiteDatasets,
    IDLE_RUN,
    isEdited,
    moveArmed,
    questionRequest,
    routeMoveV2,
    runReducer,
    type RunState,
    shownParts,
} from '../run.ts';
import { AnswerStreamError, readAnswerStream } from '../stream.ts';
import type { Answer, AnswerEvent, AnswerRequest, Route } from '../types.ts';
import { isKnownOption } from '../view.ts';
import {
    answerEvents,
    generatedAnswer,
    generatedStreams,
    streamFixtures,
    type StreamFixture,
} from './fixtures/streams.ts';
import { assertSchema, fixtureAsk, fixtureEdit } from './runFixtures.ts';

const QUESTION = 'ODA from France to Kenya';

const started = (request: AnswerRequest = { question: QUESTION }): RunState =>
    runReducer(IDLE_RUN, { type: 'start', request });

/** Read `fixture`'s transcript, sending each event and the end to the
 *  reducer as useSearchRunV2 does; every state along the way. */
const runOver = async (fixture: StreamFixture) => {
    let state = started();
    const states: RunState[] = [state];
    const body = new Response(fixture.transcript).body;
    assert.ok(body);

    try {
        const outcome = await readAnswerStream(body, {
            onEvent: (event) => {
                state = runReducer(state, { type: 'event', event });
                states.push(state);
            },
        });
        state = runReducer(state, { type: 'outcome', outcome });
    } catch (error) {
        assert.ok(error instanceof AnswerStreamError);
        state = runReducer(state, {
            type: 'failed',
            failure: { kind: 'transport', code: error.code, message: error.message },
        });
    }

    return { state, states };
};

const allFixtures: [string, StreamFixture][] = [
    ...Object.entries(streamFixtures),
    ...Object.entries(generatedStreams),
];

test('runReducer: every stream fixture ends as its transcript ends', async () => {
    for (const [name, fixture] of allFixtures) {
        const { state, states } = await runOver(fixture);

        // interpreting until `interpretation`, interpreted until the end.
        const phases = states.map((each) => each.phase);
        const interpretedAt = fixture.events.findIndex((e) => e.event === 'interpretation') + 1;
        assert.ok(
            phases.slice(0, interpretedAt).every((phase) => phase === 'interpreting'),
            name,
        );

        switch (fixture.ends.kind) {
            case 'answer':
                assert.equal(state.phase, 'answered', name);
                assert.deepEqual(state.answer, fixture.ends.answer, name);
                assert.equal(state.failure, null, name);
                assert.deepEqual(
                    shownParts(state).map(({ part }) => part),
                    fixture.ends.answer.parts,
                    name,
                );
                break;
            case 'problem':
                assert.equal(state.phase, 'failed', name);
                assert.deepEqual(state.failure, {
                    kind: 'problem',
                    problem: fixture.ends.problem,
                    status: fixture.ends.problem.status ?? null,
                });
                assert.equal(state.answer, null, name);
                break;
            case 'cut':
                assert.equal(state.phase, 'failed', name);
                assert.equal(state.failure?.kind, 'transport', name);
                assert.equal(state.failure.kind === 'transport' && state.failure.code, 'cut');
                break;
        }
    }
});

test('runReducer: an error after one part keeps that part and fails the run', async () => {
    const { state } = await runOver(streamFixtures.errorAfterOnePart);
    assert.equal(state.phase, 'failed');
    assert.deepEqual(
        shownParts(state).map(({ index }) => index),
        [0],
    );
});

test('runReducer: a cut stream keeps every part it read', async () => {
    const { state } = await runOver(streamFixtures.cut);
    const parts = streamFixtures.cut.events.flatMap((e) => (e.event === 'part' ? [e.data] : []));
    assert.deepEqual(
        shownParts(state).map(({ part }) => part),
        parts,
    );
});

test('runReducer: events after the run settled change nothing', () => {
    const answer = generatedAnswer('definite-single.definiteSingle.json');
    let state = started();
    for (const event of answerEvents(answer)) {
        state = runReducer(state, { type: 'event', event });
    }
    const settled = state;
    state = runReducer(state, { type: 'event', event: { event: 'part', data: answer.parts[0]! } });
    state = runReducer(state, {
        type: 'failed',
        failure: { kind: 'transport', code: 'cut', message: 'late' },
    });
    assert.equal(state, settled);
});

/** `answer`'s events with `route` on `interpretation` and the answer, as
 *  route 4 sends them for a question asked with `route: true`. */
const routedEvents = (answer: Answer, route: Route): AnswerEvent[] =>
    answerEvents({ ...answer, route }).map((event) =>
        event.event === 'interpretation' ? { ...event, data: { ...event.data, route } } : event,
    );

for (const [mode, move] of [
    ['offer', 'offer'],
    ['auto', 'auto'],
] as const) {
    test(`Studio route ${mode}: the run's move is ${move} from interpretation, before any part`, () => {
        const route: Route = { mode, probability: 0.82 };
        const events = routedEvents(generatedAnswer('served-options.servedMulti.json'), route);
        const interpretation = events.find((e) => e.event === 'interpretation');
        assertSchema('SseInterpretation', interpretation?.data);

        let state = started(questionRequest(QUESTION, { studioRouting: true }));
        assert.equal(routeMoveV2(state.route, { guestOutOfPrompts: false }), null);

        for (const event of events) {
            state = runReducer(state, { type: 'event', event });
            if (event.event === 'interpretation') {
                assert.equal(state.phase, 'interpreted');
                assert.equal(state.stream.progress, 0);
                assert.deepEqual(state.route, route);
                assert.equal(routeMoveV2(state.route, { guestOutOfPrompts: false }), move);
            }
        }

        assert.equal(state.phase, 'answered');
        assert.equal(routeMoveV2(state.route, { guestOutOfPrompts: false }), move);
    });
}

test('moveArmed: an auto route moves from interpretation on, and a failed run does not', () => {
    const events = routedEvents(generatedAnswer('served-options.servedMulti.json'), {
        mode: 'auto',
        probability: 0.9,
    });
    let state = started(questionRequest(QUESTION, { studioRouting: true }));
    const armedAt = (each: RunState) =>
        moveArmed(each.phase, routeMoveV2(each.route, { guestOutOfPrompts: false }));

    assert.equal(armedAt(state), false);

    for (const event of events) {
        state = runReducer(state, { type: 'event', event });
        assert.equal(armedAt(state), state.phase !== 'interpreting', event.event);
        if (event.event === 'interpretation') assert.equal(state.stream.progress, 0);
    }

    const failed = runReducer(
        runReducer(started(questionRequest(QUESTION, { studioRouting: true })), {
            type: 'event',
            event: events.find((e) => e.event === 'interpretation')!,
        }),
        { type: 'failed', failure: { kind: 'transport', code: 'cut', message: 'cut' } },
    );
    assert.equal(armedAt(failed), false);
    assert.equal(moveArmed('answered', 'offer'), false);
    assert.equal(moveArmed('interpreted', 'out_of_prompts'), false);
});

test('routeMoveV2: a guest with no free prompt is offered Studio in place of the move', () => {
    assert.equal(
        routeMoveV2({ mode: 'auto', probability: 0.9 }, { guestOutOfPrompts: true }),
        'out_of_prompts',
    );
    assert.equal(
        routeMoveV2({ mode: 'offer', probability: 0.6 }, { guestOutOfPrompts: true }),
        'offer',
    );
});

test('routeMoveV2: a mode other than auto offers Studio and never moves', () => {
    const route = { mode: 'suggest', probability: 0.9 } as unknown as Route;

    assert.equal(routeMoveV2(route, { guestOutOfPrompts: false }), 'offer');
    assert.equal(routeMoveV2(route, { guestOutOfPrompts: true }), 'offer');
});

test("previewCleared drops the dataset's preview and keeps the others", () => {
    let state = runReducer(started(), { type: 'previewStart', dataset: 'spec_a' });
    state = runReducer(state, { type: 'previewStart', dataset: 'spec_b' });
    state = runReducer(state, { type: 'previewCleared', dataset: 'spec_a' });

    assert.deepEqual(state.previews, { spec_b: { phase: 'loading' } });
});

test('a part action shows its part in place of the answer part at its index', () => {
    const answer = generatedAnswer('multi-candidate.multiCandidate.json');
    const described = generatedAnswer('definite-single.definiteSingle.json').parts[0]!;
    let state = runReducer(started(), {
        type: 'outcome',
        outcome: { kind: 'answer', answer, state: { ...IDLE_RUN.stream } },
    });

    state = runReducer(state, { type: 'partDataset', index: 0, dataset: 'spec_x' });
    assert.deepEqual(state.actions[0], { phase: 'loading', kind: 'dataset', dataset: 'spec_x' });
    assert.equal(shownParts(state)[0]?.part, answer.parts[0]);

    state = runReducer(state, { type: 'partAnswered', index: 0, part: described });
    assert.deepEqual(shownParts(state)[0], { index: 0, part: described });
    assert.deepEqual(definiteDatasets(shownParts(state).map(({ part }) => part)), [
        described.status === 'definite' ? described.dataset.id : '',
    ]);

    // A late answer for an action no longer loading changes nothing.
    const settled = state;
    state = runReducer(state, {
        type: 'partFailed',
        index: 0,
        failure: { kind: 'transport', code: 'network', message: 'late' },
    });
    assert.equal(state, settled);
});

test('an edit action records the stored dataset, then its part', () => {
    let state = runReducer(started(), { type: 'partEdit', index: 1 });
    state = runReducer(state, { type: 'partStored', index: 1, stored: { id: 'spec_y' } });
    assert.deepEqual(state.actions[1], {
        phase: 'loading',
        kind: 'edit',
        stored: { id: 'spec_y' },
    });
});

test('requests: each body fits the contract', () => {
    assertSchema('AnswerRequest', questionRequest(QUESTION, { studioRouting: false }));
    assertSchema('AnswerRequest', questionRequest(QUESTION, { studioRouting: true }));
    assert.deepEqual(questionRequest(QUESTION, { studioRouting: false }), { question: QUESTION });
    assertSchema('AnswerRequest', datasetRequest('spec_169304e0963fceebb643825ae25a745c'));
    assert.deepEqual(datasetRequest('spec_169304e0963fceebb643825ae25a745c'), {
        base: 'spec_169304e0963fceebb643825ae25a745c',
    });
    assertSchema('AnswerRequest', fixtureAsk());
    assertSchema('DatasetCreateRequest', fixtureEdit());
});

test('addresses: route 7 and route 11 take their parameters in the query', () => {
    const options = new URL(optionsHref('spec_a', 'recipient', 'tok/1'), 'https://x');
    assert.equal(options.pathname, '/v2/datasets/spec_a/options');
    // Route 7 answers its maximum page, so one read holds most axes whole.
    assert.deepEqual(Object.fromEntries(options.searchParams), {
        axis: 'recipient',
        page_size: '500',
        page_token: 'tok/1',
    });
    assert.equal(
        new URL(optionsHref('spec_a', 'source'), 'https://x').search,
        '?axis=source&page_size=500',
    );
    assert.equal(
        new URL(optionsHref('spec_a', 'base_year', undefined, 'GTQ'), 'https://x').search,
        '?axis=base_year&page_size=500&currency=GTQ',
    );

    const rows = new URL(rowsHref('spec_a', 'cv_b'), 'https://x');
    assert.equal(rows.pathname, '/v2/datasets/spec_a/versions/cv_b/data');
    // A preview reads the rows it shows, and no more.
    assert.deepEqual(Object.fromEntries(rows.searchParams), {
        format: 'json',
        page_size: '500',
        order: 'newest',
    });
});

/** A fetch that answers every request with `body` as JSON, status 200. */
const answering = (body: unknown) => {
    const answer: (url: string, init?: RequestInit) => Promise<Response> = async () =>
        Response.json(body);

    return apisReplies(answer);
};

/** A fetch whose `body` the contract refuses, to prove a read rejects it. */
const malformed = (body: unknown) => async (url: string, init?: RequestInit) =>
    contractExempt(await answering(body)(url, init), 'a malformed body proves the read rejects it');

const rejectsUnreadable = async (read: Promise<unknown>) =>
    assert.rejects(read, (error: unknown) => {
        assert.ok(error instanceof DatasetsRequestError);
        assert.equal(error.status, 200);
        assert.equal(error.problem, null);
        return true;
    });

for (const [name, body] of [
    ['null', null],
    ['an array', []],
    ['items that are not objects', { items: [1, 'two'] }],
    ['no items', { partial: false, next_page_token: 'p2' }],
] as const) {
    test(`datasets: a 2xx body of ${name} is unreadable to every read that expects a page`, async () => {
        await rejectsUnreadable(readRows('spec_a', 'cv_b', { fetchImpl: malformed(body) }));
        await rejectsUnreadable(
            readOptions('spec_a', 'recipient', undefined, { fetchImpl: malformed(body) }),
        );
    });
}

test('datasets: an options page with no partial member is unreadable', async () => {
    await rejectsUnreadable(
        readOptions('spec_a', 'recipient', undefined, { fetchImpl: malformed({ items: [] }) }),
    );
});

test('datasets: an option without an id or label is unreadable', async () => {
    await rejectsUnreadable(
        readOptions('spec_a', 'recipient', undefined, {
            fetchImpl: malformed({ partial: false, items: [{ label: 'Kenya' }] }),
        }),
    );
});

test('datasets: a currency whose price basis has no coverage years or no active flag is unreadable', async () => {
    const currency = (current: unknown) => ({
        partial: false,
        items: [{ kind: 'currency', id: 'EUR', label: 'euros', current, edits: [] }],
    });

    await rejectsUnreadable(
        readOptions('spec_a', 'currency', undefined, {
            fetchImpl: malformed(currency({ coverage: { from: 2000 } })),
        }),
    );
    await rejectsUnreadable(
        readOptions('spec_a', 'currency', undefined, {
            fetchImpl: malformed(currency({ coverage: { from: 2000, to: 2024 } })),
        }),
    );
    const page = await readOptions('spec_a', 'currency', undefined, {
        fetchImpl: answering(currency({ coverage: { from: 2000, to: 2024 }, active: false })),
    });
    const [euros] = page.items;
    assert.ok(euros && isKnownOption(euros) && euros.kind === 'currency');
    assert.deepEqual(euros.current?.coverage, { from: 2000, to: 2024 });
});

test('datasets: an option whose edits are absent or miss a member is unreadable', async () => {
    const entity = { kind: 'entity', id: 'country/KEN', label: 'Kenya' };

    for (const item of [entity, { ...entity, edits: [{ label: 'Kenya', change: 'set' }] }]) {
        await rejectsUnreadable(
            readOptions('spec_a', 'recipient', undefined, {
                fetchImpl: malformed({ partial: false, items: [item] }),
            }),
        );
    }
});

test('datasets: route 5 answering null, or an id that is not a string, is unreadable', async () => {
    await rejectsUnreadable(postEdit(fixtureEdit(), { fetchImpl: malformed(null) }));
    await rejectsUnreadable(postEdit(fixtureEdit(), { fetchImpl: malformed({ id: 7 }) }));
});

test('an ask on one part answers that part and keeps every other part', () => {
    const mixed = generatedAnswer('two-part-ambiguous.twoPartAmbiguous.json');
    const chosen = generatedAnswer('definite-single.definiteSingle.json').parts[0]!;
    const request: AnswerRequest = { parts: [{ text: 'ODA', time: '2022' }] };
    let state = runReducer(started(), {
        type: 'outcome',
        outcome: { kind: 'answer', answer: mixed, state: { ...IDLE_RUN.stream } },
    });

    state = runReducer(state, { type: 'partAsk', index: 1, request });
    assert.deepEqual(state.actions[1], { phase: 'loading', kind: 'ask', request });
    state = runReducer(state, { type: 'partAnswered', index: 1, part: chosen });

    assert.deepEqual(shownParts(state), [
        { index: 0, part: mixed.parts[0] },
        { index: 1, part: chosen },
    ]);
    assert.equal(isEdited(state), true);
});

test('a second action that fails leaves the part the first one answered', () => {
    const answer = generatedAnswer('multi-candidate.multiCandidate.json');
    const described = generatedAnswer('definite-single.definiteSingle.json').parts[0]!;
    let state = runReducer(started(), {
        type: 'outcome',
        outcome: { kind: 'answer', answer, state: { ...IDLE_RUN.stream } },
    });

    state = runReducer(state, { type: 'partDataset', index: 0, dataset: 'spec_x' });
    state = runReducer(state, { type: 'partAnswered', index: 0, part: described });
    state = runReducer(state, { type: 'partEdit', index: 0 });
    // While the edit loads, and once it fails, the described part shows.
    assert.equal(shownParts(state)[0]?.part, described);

    const failure = { kind: 'transport', code: 'network', message: 'down' } as const;
    state = runReducer(state, { type: 'partFailed', index: 0, failure });

    assert.deepEqual(state.actions[0], { phase: 'failed', kind: 'edit', failure });
    assert.equal(shownParts(state)[0]?.part, described);
    assert.equal(isEdited(state), true);
});

test('askChangesPart: a base or a one-part request changes a part; a question or several parts do not', () => {
    assert.equal(askChangesPart({ base: 'spec_a' }), true);
    assert.equal(askChangesPart({ parts: [{ text: 'ODA' }] }), true);
    assert.equal(askChangesPart({ parts: [{ text: 'ODA' }, { text: 'GDP' }] }), false);
    assert.equal(askChangesPart({ question: 'ODA to Kenya' }), false);
});

test('canRetry: a problem is sent again only when its action is retry', () => {
    const problem = (action: 'retry' | 'fix' | 'stop', code = 'rate_limited') => ({
        kind: 'problem' as const,
        problem: { type: 'about:blank', code, action, status: 429 },
        status: 429,
    });

    assert.equal(canRetry(problem('retry')), true);
    assert.equal(canRetry(problem('retry', 'allowance_exhausted')), false);
    assert.equal(canRetry(problem('fix')), false);
    assert.equal(canRetry(problem('stop')), false);
    assert.equal(canRetry({ kind: 'transport', code: 'cut', message: 'cut' }), true);
});

test('canRetryPreview: every failed preview can be asked for again but one of withdrawn data or a spent allowance', () => {
    for (const [code, action, again] of [
        ['version_expired', 'fix', true],
        ['version_replaced', 'fix', true],
        ['request_invalid', 'stop', true],
        ['version_withdrawn', 'stop', false],
        ['allowance_exhausted', 'retry', false],
    ] as const) {
        const problem = { type: 'about:blank', code, action, status: 410 };

        assert.equal(canRetryPreview({ kind: 'problem', problem, status: 410 }), again, code);
    }

    assert.equal(canRetryPreview({ kind: 'transport', code: 'cut', message: 'cut' }), true);
});
