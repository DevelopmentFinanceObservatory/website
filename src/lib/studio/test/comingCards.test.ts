import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import type { Widget } from '../../chat/widgets.ts';
import {
    comingAfter,
    comingCards,
    comingEnded,
    comingEntriesOf,
    comingStopped,
    type ComingState,
    NO_COMING,
    NONE_COMING,
    plannedCards,
    savedCards,
} from '../comingCards.ts';
import type { ActivityStepFrame, ComponentCreated, StudioFrame } from '../wire.ts';

const read = <T>(name: string): T =>
    JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8')) as T;

// The harness's running line announcing two cards (s1.0, s1.1), and a card
// naming s1.0.
const line = read<ActivityStepFrame>('event-24-activity-step-coming-cards.json');
const created = read<ComponentCreated>('event-06-component-created.json');
const ids = (state: ComingState) => state.announced.map((card) => card.id);
const after = (frames: StudioFrame[], state = NO_COMING, turn = 2) =>
    frames.reduce((held, frame) => comingAfter(held, frame, turn), state);
const step = (status: ActivityStepFrame['status'], id = line.step_id): ActivityStepFrame => ({
    event: 'activity.step',
    seq: 9,
    step_id: id,
    label: 'Making charts',
    status,
});

test('an announced card holds a place from its running line until a card names it, its line closes, or the stream ends', () => {
    const announced = after([line]);

    assert.deepEqual(
        announced.announced.map(({ id, type, title, turn, stepId }) => [
            id,
            type,
            title,
            turn,
            stepId,
        ]),
        [
            ['s1.0', 'stat_card', 'Official aid to Ethiopia', 2, 's1'],
            ['s1.1', 'line_chart', 'Official aid to Ethiopia by donor', 2, 's1'],
        ],
    );
    // The same line again adds nothing, and another line's close leaves it.
    assert.equal(after([line, step('complete', 's9')], announced), announced);
    assert.deepEqual(ids(after([created], announced)), ['s1.1']);

    for (const end of [
        step('complete'),
        { event: 'done', seq: 9, trace_id: 't' },
        { event: 'error', seq: 9, error: { error: 'internal', detail: 'x' } },
        read<StudioFrame>('event-03-plan-proposed.json'),
        read<StudioFrame>('event-14-elicitation-questions.json'),
    ] as StudioFrame[]) {
        assert.deepEqual(ids(after([end], announced)), [], end.event);
    }

    // A stream that drops ends them too.
    assert.deepEqual(ids(comingEnded(announced)), []);
    assert.equal(comingEnded(NO_COMING), NO_COMING);
});

test('the cards of a drawing line that failed keep their places until another line announces cards, a card comes, or the stream ends', () => {
    const failed = after([line, step('failed')]);
    const again = {
        ...line,
        step_id: 's2',
        coming: [{ ...line.coming![0]!, placeholder_id: 's2.0' }],
    };

    assert.deepEqual(ids(failed), ['s1.0', 's1.1']);
    assert.deepEqual(ids(after([step('running', 's8'), step('complete', 's8')], failed)), [
        's1.0',
        's1.1',
    ]);
    assert.deepEqual(ids(after([again], failed)), ['s2.0']);
    assert.deepEqual(ids(after([created], failed)), []);
    assert.deepEqual(ids(after([{ event: 'done', seq: 9, trace_id: 't' }], failed)), []);
});

test('an announced entry of another type, or without an id or a title, is dropped', () => {
    assert.deepEqual(
        comingEntriesOf([
            { placeholder_id: 'a.0', type: 'scatter_chart', title: 'T' },
            { placeholder_id: 'a.1', type: 'table', title: 'T' },
            { placeholder_id: '', type: 'table', title: 'T' },
            { placeholder_id: 'a.3', type: 'table' },
            'a.4',
        ]).map((entry) => entry.id),
        ['a.1'],
    );
    assert.deepEqual(comingEntriesOf(null), []);
});

// The harness's second running frame of the open line s3, expecting a line chart.
const expecting = read<ActivityStepFrame>('event-25-activity-step-expected-cards.json');
const search = { ...step('running', 's8'), tool: 'search' } as ActivityStepFrame;
const afterIn = after;
const expected = () => comingAfter(NO_COMING, expecting, 1);

test('expected cards are outlined by the kinds the page knows, beside no other placeholder', () => {
    const outlined = (value: unknown) =>
        comingAfter(
            NO_COMING,
            { ...expecting, expected_cards: value } as ActivityStepFrame,
            1,
        ).announced.map(({ id, type, title, expected: guess }) => [id, type, title, guess]);

    assert.deepEqual(outlined([{ type: 'line_chart' }]), [['expected.0', 'line_chart', '', true]]);
    // In order, with a kind the page does not know dropped, and three at most.
    assert.deepEqual(
        outlined(
            ['bar_chart', 'pie', 'table', 'stat_card', 'line_chart'].map((type) => ({
                type,
            })),
        ),
        [
            ['expected.0', 'bar_chart', '', true],
            ['expected.1', 'table', '', true],
            ['expected.2', 'stat_card', '', true],
        ],
    );

    for (const value of ['line_chart', ['line_chart'], [{ type: 'pie' }], [], 1, null]) {
        assert.deepEqual(outlined(value), [], String(value));
    }

    // Sent again, beside announced cards or while a plan runs, it adds nothing.
    const held = expected();
    const announced = after([line]);

    assert.equal(comingAfter(held, expecting, 1), held);
    assert.equal(comingAfter(announced, expecting, 2), announced);

    const running = after([read<StudioFrame>('event-16-plan-approved.json')]);

    assert.equal(comingAfter(running, expecting, 2), running);
});

test('an expected card outlives its line and ends at the first announced batch, any created card or the stream’s end', () => {
    const held = expected();
    const after = (frames: StudioFrame[], state: ComingState) => afterIn(frames, state, 1);

    assert.equal(after([step('complete', expecting.step_id)], held), held);
    assert.equal(after([step('running', 's4'), step('failed', 's4')], held), held);
    assert.deepEqual(ids(after([line], held)), ['s1.0', 's1.1']);

    const endings: StudioFrame[] = [
        created,
        { ...created, created_from: { step_id: 's9' } },
        read('event-14-elicitation-questions.json'),
        read('event-03-plan-proposed.json'),
        { event: 'done', seq: 10 } as StudioFrame,
        { event: 'error', seq: 10 } as StudioFrame,
    ];

    for (const frame of endings) {
        assert.deepEqual(ids(after([frame], held)), [], frame.event);
    }

    // A turn that announced or created a card takes no other, sent again once
    // its line has closed, and neither does one the reader stopped. The next
    // turn does.
    for (const settled of [
        after([line, step('complete')], held),
        after([created], held),
        comingStopped(held, 1),
    ]) {
        assert.deepEqual(ids(after([expecting], settled)), []);
        assert.deepEqual(ids(comingAfter(comingAfter(settled, expecting, 3), search, 3)), [
            'expected.0',
        ]);
    }

    assert.deepEqual(ids(comingEnded(held)), []);
});

test('the tools the first turn opens on keep its expected card when one is a search or a fetch, and end it otherwise', () => {
    const tool = (name: string | null, status: ActivityStepFrame['status'] = 'running') =>
        ({ ...step(status, 's8'), tool: name }) as ActivityStepFrame;
    const held = expected();
    const after = (frames: StudioFrame[], state: ComingState) => afterIn(frames, state, 1);
    const sought = (state: ComingState) => state.announced.map((card) => !!card.sought);

    assert.deepEqual(sought(held), [false]);

    // A line with no tool decides nothing, and nor does one that only closes.
    for (const frame of [tool(null), tool('recall', 'complete'), tool('search', 'failed')]) {
        assert.equal(after([frame], held), held);
    }

    for (const name of ['search', 'fetch']) {
        const looking = after([tool(name)], held);

        assert.deepEqual(sought(looking), [true], name);
        assert.equal(after([tool('search'), tool('recall'), tool('fetch')], looking), looking);
    }

    // The datasets a question brings come as a line that only closes, which
    // ends no opening, also beside a tool that runs.
    const seeds = { ...step('complete', 's7'), tool: 'receive_seeds' } as ActivityStepFrame;

    assert.deepEqual(sought(after([seeds, tool('fetch')], held)), [true]);
    assert.deepEqual(sought(after([tool('recall'), seeds, tool('fetch')], held)), [true]);

    // Run together, they keep it wherever the search stands among them.
    for (const name of ['recall', 'sources']) {
        const opening = after([tool(name)], held);

        assert.deepEqual(sought(opening), [false], name);

        const both = after([tool('search')], opening);

        assert.deepEqual(sought(both), [true], name);
        assert.equal(after([tool(name, 'complete'), tool('search', 'complete')], both), both);
    }

    for (const name of ['recall', 'sources', 'explain_dfo', 'Search']) {
        const opening = after([tool(name)], held);

        assert.deepEqual(sought(opening), [false], name);
        assert.deepEqual(ids(after([tool(name, 'failed')], opening)), [], name);

        const ended = after([tool(name, 'complete')], opening);

        assert.deepEqual(ids(ended), [], name);
        // Neither the field sent again nor a later search brings it back.
        assert.deepEqual(ids(after([tool('search'), expecting], ended)), [], name);
        assert.deepEqual(ids(after([line], ended)), ['s1.0', 's1.1'], name);
        assert.deepEqual(
            ids(comingAfter(comingAfter(ended, expecting, 3), search, 3)),
            ['expected.0'],
            name,
        );
    }
});

test('a later turn outlines its expected cards at its first search or fetch, whatever ran before', () => {
    const tool = (name: string, status: ActivityStepFrame['status'] = 'running') =>
        ({ ...step(status, `s-${name}`), tool: name }) as ActivityStepFrame;
    const recalled = [tool('recall'), tool('recall', 'complete')];
    const shown = (frames: StudioFrame[]) =>
        after(frames).announced.map(({ id, type, sought }) => [id, type, !!sought]);

    assert.deepEqual(shown([expecting, ...recalled]), []);

    for (const name of ['search', 'fetch']) {
        for (const frames of [
            [expecting, tool(name)],
            [expecting, ...recalled, tool(name)],
            [...recalled, tool(name), expecting],
        ]) {
            assert.deepEqual(shown(frames), [['expected.0', 'line_chart', true]], name);
        }
    }

    // A card, a stop, a running plan or the next turn leaves nothing for a later search.
    assert.deepEqual(shown([expecting, created, search]), []);
    assert.deepEqual(ids(after([search], comingStopped(after([expecting]), 2))), []);
    assert.deepEqual(shown([expecting, read('event-16-plan-approved.json'), search]), []);
    assert.deepEqual(ids(comingAfter(after([expecting]), search, 3)), []);
});

test('a pause ends a guess, and a continuation that sends its own is outlined', () => {
    const outlined = (state: ComingState) =>
        state.announced.map(({ type, sought }) => [type, !!sought]);
    const bars = {
        ...expecting,
        step_id: 's9',
        expected_cards: [{ type: 'bar_chart' }],
    } as ActivityStepFrame;
    const recalled = (['running', 'complete'] as const).map(
        (status) => ({ ...step(status, 's7'), tool: 'recall' }) as ActivityStepFrame,
    );

    for (const name of ['event-14-elicitation-questions.json', 'event-03-plan-proposed.json']) {
        const pause = read<StudioFrame>(name);

        for (const turn of [1, 2]) {
            const paused = after([expecting, pause], NO_COMING, turn);

            assert.deepEqual(outlined(after([search], paused, turn)), [], `${name} ${turn}`);
            assert.deepEqual(outlined(after([bars, search], paused, turn)), [['bar_chart', true]]);
        }

        // Also where the turn had looked for data, or had opened on another tool.
        for (const opened of [[search], recalled]) {
            const paused = after([expecting, ...opened, pause], NO_COMING, 1);

            assert.equal(outlined(after([bars], paused, 1)).length, 1);
        }
    }

    // A turn the reader stopped outlines nothing, whatever its stream still sends.
    const stopped = after(
        [read('event-14-elicitation-questions.json'), bars, search],
        comingStopped(after([expecting]), 2),
    );

    assert.deepEqual(outlined(stopped), []);

    for (const end of [
        { event: 'done', seq: 9, trace_id: 't' },
        { event: 'error', seq: 9, error: { error: 'internal', detail: 'x' } },
    ] as StudioFrame[]) {
        assert.deepEqual(outlined(after([expecting, end, search])), [], end.event);
    }

    assert.deepEqual(outlined(after([search], comingEnded(after([expecting])))), []);
});

// The recorded plan run's approval stream (e2e/studio-replay/fixtures/
// plan.json), with `coming` added to its drawing line as the harness sends
// it there and nowhere else.
const planRun = (): StudioFrame[] => {
    const recorded = JSON.parse(
        readFileSync(
            new URL('../../../../e2e/studio-replay/fixtures/plan.json', import.meta.url),
            'utf8',
        ),
    ) as { turns: { segments: { frames: StudioFrame[] }[] }[] };
    const frames = recorded.turns[0]?.segments[3]?.frames ?? [];

    return frames.map((frame) =>
        frame.event === 'activity.step' &&
        frame.tool === 'make_charts' &&
        frame.status === 'running'
            ? {
                  ...frame,
                  coming: [
                      { placeholder_id: `${frame.step_id}.0`, type: 'line_chart', title: 'Gates' },
                      { placeholder_id: `${frame.step_id}.1`, type: 'line_chart', title: 'G7' },
                  ],
              }
            : frame,
    );
};

test('a running plan shows its answering step as planned until the turn’s first drawing line, which takes its place', () => {
    const frames = planRun();
    const drawingAt = frames.findIndex(
        (frame) => frame.event === 'activity.step' && Array.isArray(frame.coming),
    );
    const at = (count: number) => after(frames.slice(0, count));
    const shown = (state: ComingState) =>
        comingCards(state.announced, plannedCards({ state, waiting: null, cards: [] })).map(
            ({ id, type }) => [id, type],
        );

    assert.ok(drawingAt > 1);
    // From the approval until the drawing line there is one planned place for s4.
    assert.deepEqual(shown(at(1)), [['planned:plan_replay_gates_g7/s4', null]]);
    assert.deepEqual(shown(at(drawingAt)), [['planned:plan_replay_gates_g7/s4', null]]);
    // The drawing line's cards replace it, with no plan-id match.
    assert.deepEqual(shown(at(drawingAt + 1)), [
        ['s8.0', 'line_chart'],
        ['s8.1', 'line_chart'],
    ]);
    // Its line closes, and the stream's `done` ends the run.
    assert.deepEqual(shown(at(drawingAt + 2)), []);
    assert.deepEqual(shown(at(frames.length)), []);
});

test('a waiting plan shows its answering step as planned, and a card drawn for a running plan’s step ends it', () => {
    const steps = [
        { id: 's1', label: 'Find aid' },
        { id: 's2', label: 'Chart aid', gives_answer: true },
    ];
    const offered = after([read<StudioFrame>('event-03-plan-proposed.json')]);

    assert.deepEqual(
        plannedCards({ state: offered, waiting: { steps, answerStepId: 's2' }, cards: [] }).map(
            ({ id, type, turn }) => [id, type, turn],
        ),
        [['planned:s2', null, 2]],
    );
    assert.deepEqual(plannedCards({ state: NO_COMING, waiting: null, cards: [] }), []);

    const running = after([
        {
            event: 'plan.approved',
            seq: 1,
            plan_version_id: 'pv1',
            version: 1,
            title: 'Aid',
            steps,
            choices: [],
        },
    ]);
    const drawn = {
        kind: 'key_number',
        id: 'c1',
        label: 'Aid',
        value: '1',
        planStep: { plan_version_id: 'pv1', plan_step_id: 's2' },
    } satisfies Widget;
    const planned = (cards: Widget[]) =>
        plannedCards({ state: running, waiting: null, cards }).map((card) => card.id);

    assert.deepEqual(planned([]), ['planned:pv1/s2']);
    assert.deepEqual(planned([drawn]), []);
});

test('a planned card carries the kind its turn was first expected to draw, which outlives the guess', () => {
    const steps = [{ id: 's2', label: 'Chart aid', gives_answer: true }];
    const guessOf = (state: ComingState, waiting: { steps: typeof steps } | null) =>
        plannedCards({
            state,
            waiting: waiting && { ...waiting, answerStepId: null },
            cards: [],
        }).map(({ type, guess }) => [type, guess]);
    const proposed = read<StudioFrame>('event-03-plan-proposed.json');
    const offered = after([expecting, proposed]);
    const approved = after([read<StudioFrame>('event-16-plan-approved.json')], offered);

    assert.deepEqual(guessOf(offered, { steps }), [[null, 'line_chart']]);
    assert.deepEqual(guessOf(approved, null)[0], [null, 'line_chart']);
    // Another turn's guess says nothing about this plan.
    assert.deepEqual(guessOf(comingAfter(after([expecting]), proposed, 3), { steps }), [
        [null, undefined],
    ]);
});

test('no placeholders read as the one empty list', () => {
    assert.equal(comingCards([], []), NONE_COMING);
});

test('a saved card names no placeholder', () => {
    const other = { id: 'c2', turn: 1 };
    const landed = { id: 'c1', turn: 2, placeholderId: 's1.0' };
    const cards = [landed, other];

    assert.deepEqual(JSON.parse(JSON.stringify(savedCards(cards))), [{ id: 'c1', turn: 2 }, other]);
    assert.equal(savedCards([other]).length, 1);
    // The live card keeps it.
    assert.equal(landed.placeholderId, 's1.0');
});
