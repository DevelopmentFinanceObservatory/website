/**
 * `useSlots`, driven through hookRuntime.ts: a card's fit and an arrival
 * that start in the same task both survive, unmount clears the prune timers
 * of a card and a placeholder still fading, and placeholders (`coming`)
 * stand in the rows until their cards take their places. The hook is
 * bundled with `react` aliased to hookRuntime.ts and `@` to `src`.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { after, before, type TestContext, test } from 'node:test';

import { ghostSpan } from '../../../components/organisms/Studio/canvas/comingGhosts.ts';
import { build } from 'esbuild';

import {
    LAND_MS,
    LEAVE_MS,
    resolveCardView,
    SPARK_W,
    widthRange,
    WIPE_MS,
} from '../../../components/organisms/Studio/canvas/layout.ts';
import {
    fit,
    columnTarget,
    dragTarget,
    type DropTarget,
    moveTo,
    rectsOf,
    type RowsState,
    setHeight,
    setWidth,
} from '../../../components/organisms/Studio/canvas/rows.ts';
import type {
    SavedBoard,
    useSlots as UseSlots,
} from '../../../components/organisms/Studio/canvas/useSlots.ts';
import type { ReaderMarks } from '../../chat/history.ts';
import type { Widget } from '../../chat/widgets.ts';
import {
    type ComingCard,
    comingAfter,
    comingCards,
    type ComingState,
    NO_COMING,
    plannedCards,
} from '../comingCards.ts';
import type { StudioFrame } from '../wire.ts';
import type { renderHook as RenderHook, useState as UseState } from './hookRuntime.ts';

const REPO = join(import.meta.dirname, '../../../..');

let out: string;
let useSlots: typeof UseSlots;
let renderHook: typeof RenderHook;
let useState: typeof UseState;

before(async () => {
    out = await mkdtemp(join(tmpdir(), 'use-slots-'));

    const file = join(out, 'useSlots.mjs');

    await build({
        stdin: {
            contents: [
                "export { useSlots } from '@/components/organisms/Studio/canvas/useSlots';",
                "export { renderHook, useState } from './src/lib/studio/test/hookRuntime.ts';",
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

    // The browser's timers, which the hook reads off `window`.
    Object.assign(globalThis, {
        window: globalThis,
        requestAnimationFrame: (run: () => void) => setImmediate(run),
        cancelAnimationFrame: (id: NodeJS.Immediate) => clearImmediate(id),
    });

    ({ useSlots, renderHook, useState } = await import(pathToFileURL(file).href));
});

after(async () => {
    await rm(out, { recursive: true, force: true });
});

const stat = (id: string): Widget =>
    ({ kind: 'key_number', id, label: id, value: '1', turn: 1 }) as Widget;

// The props the hook reads besides the widgets, held stable across renders.
const fixed = {
    views: {},
    notes: {},
    turns: {},
    shapes: { ratios: {}, pitches: {}, shownRows: {} },
    viewCols: 60,
};

test('a card fit and an arrival that start in one task both survive', async () => {
    const props = { widgets: [stat('a')] };
    const tick = () => new Promise((resolve) => setImmediate(resolve));
    const hook = renderHook(
        () => {
            const [, bump] = useState(0);

            return { bump, slots: useSlots({ ...fixed, widgets: props.widgets }) };
        },
        { rendersLater: true },
    );

    await hook.settle();

    const { w, h } = hook.result().slots.slots['a']!;

    // A new card arrives and its sync frame is queued. Before it runs, the
    // first card reports a taller need at its width.
    props.widgets = [stat('a'), stat('b')];
    hook.result().bump(1);
    await tick();
    hook.result().slots.fitCard('a', {
        rows: h + 3,
        width: w,
        settled: true,
        shaped: false,
        flex: { min: h + 3, max: h + 3, ideal: h + 3 },
    });
    await hook.settle();

    const { slots } = hook.result().slots;

    assert.equal(slots['a']?.h, h + 3);
    assert.ok(slots['b']);
    hook.unmount();
});

// The timers the hook has set and not yet fired or cleared, on mocked time.
const timersOf = (t: TestContext) => {
    t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
    // The hook stamps a fade with performance.now(), which runs on the mocked
    // clock through Date.
    t.mock.method(performance, 'now', () => Date.now());

    const pending = new Set<unknown>();
    const set = globalThis.setTimeout;
    const clear = globalThis.clearTimeout;

    t.mock.method(globalThis, 'setTimeout', (run: () => void, ms?: number) => {
        const id: unknown = set(() => {
            pending.delete(id);
            run();
        }, ms);

        pending.add(id);

        return id;
    });
    t.mock.method(globalThis, 'clearTimeout', (id: Parameters<typeof clear>[0]) => {
        pending.delete(id);
        clear(id);
    });

    return { pending };
};

test('a card and a placeholder taken off fade and are pruned, and unmount clears a pending prune', async (t) => {
    const { pending } = timersOf(t);
    const props: Props = { widgets: [stat('a'), stat('b')], coming: announced() };
    const hook = ghostBoard(props);

    await hook.settle();

    // Card b and the placeholders come off and are pruned once their sync's
    // timer fires.
    props.widgets = [stat('a')];
    props.coming = [];
    hook.result().bump(1);
    await hook.settle();
    assert.equal(hook.result().slots.slots['b']?.leaving, true);

    // The placeholders keep their places while their cards may still land.
    const leaving = () => hook.result().slots.ghosts.map((ghost) => [ghost.id, ghost.leaving]);

    assert.deepEqual(leaving(), [
        ['s1.0', false],
        ['s1.1', false],
    ]);
    t.mock.timers.tick(LAND_MS);
    await hook.settle();
    assert.deepEqual(leaving(), [
        ['s1.0', true],
        ['s1.1', true],
    ]);

    t.mock.timers.tick(LEAVE_MS);
    await hook.settle();
    assert.deepEqual(Object.keys(hook.result().slots.slots), ['a']);
    assert.deepEqual(hook.result().slots.ghosts, []);

    // A timer still pending at unmount is cleared there.
    props.widgets = [];
    hook.result().bump(2);
    await hook.settle();
    assert.ok(pending.size > 0);
    hook.unmount();
    assert.equal(pending.size, 0);
});

// The harness's running line announcing a key number (s1.0) and a line
// chart (s1.1) in page turn 2, as the stream gives them to the canvas.
const read = <T>(name: string): T =>
    JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8')) as T;
const line = read<StudioFrame>('event-24-activity-step-coming-cards.json');
const approved = read<StudioFrame>('event-16-plan-approved.json');
const shown = (state: ComingState) =>
    comingCards(state.announced, plannedCards({ state, waiting: null, cards: [] }));
// The titles are long enough for the key number's outline to stand level with the
// chart's.
const announced = (): readonly ComingCard[] =>
    shown(comingAfter(NO_COMING, line, 2)).map((ghost) => ({
        ...ghost,
        title: `${ghost.title}, as the donors reported it to the OECD`,
    }));
// A second line of the turn: a line chart and two key numbers, the second of
// which stacks under the first beside the chart.
const stacking = {
    ...line,
    step_id: 's2',
    coming: [
        { placeholder_id: 's2.0', type: 'line_chart', title: 'Aid by donor' },
        { placeholder_id: 's2.1', type: 'stat_card', title: 'Aid in 2023' },
        { placeholder_id: 's2.2', type: 'stat_card', title: 'Aid in 2024' },
    ],
} as StudioFrame;

// A card of `turn`, naming the placeholder it fills as useChat's TurnWidget does.
// A note of a few lines.
const NOTE = 'The figures are net of repayments. '.repeat(10);

// A key number as tall as most, which a narrow chart can stand level with.
const card = (id: string, turn: number, placeholderId?: string): Widget =>
    ({
        kind: 'key_number',
        id,
        label: `Official development assistance from the Group of Seven (${id})`,
        value: '1',
        turn,
        ...(placeholderId && { placeholderId }),
    }) as Widget;

type Props = {
    widgets: Widget[];
    coming: readonly ComingCard[];
    saves?: SavedBoard[];
    viewCols?: number;
    column?: boolean;
    anchors?: Record<number, string>;
    replacedIds?: Record<string, string>;
    initialLayout?: Record<string, { col: number; row: number; w: number; h: number }>;
    initialOrder?: string[][][];
    initialPads?: Record<string, number>;
    initialMine?: ReaderMarks;
};

const ghostBoard = (props: Props) =>
    renderHook(() => {
        const [, bump] = useState(0);
        // The turn useChat stamps on each card (TurnWidget).
        const turns = Object.fromEntries(
            props.widgets.flatMap((widget) => {
                const { turn } = widget as { turn?: number };

                return turn === undefined ? [] : [[widget.id, turn]];
            }),
        );

        return {
            bump,
            slots: useSlots({
                ...fixed,
                viewCols: props.viewCols ?? fixed.viewCols,
                column: props.column,
                turns,
                widgets: props.widgets,
                coming: props.coming,
                anchors: props.anchors,
                replacedIds: props.replacedIds,
                initialLayout: props.initialLayout,
                initialOrder: props.initialOrder,
                initialPads: props.initialPads,
                initialMine: props.initialMine,
                onLayoutChange: saving(props),
            }),
        };
    });

// A saved board with each card on a row of its own, as its reader left it, and
// every card `h` rows tall.
const apart = (ids: string[], h = 8): Pick<Props, 'initialLayout' | 'initialOrder'> => ({
    initialLayout: Object.fromEntries(
        ids.map((id, i) => [id, { col: 0, row: (h + 1) * i, w: 14, h }]),
    ),
    initialOrder: ids.map((id) => [[id]]),
});

// One stable save callback per props object.
const savers = new WeakMap<Props, (saved: unknown) => void>();
const saving = (props: Props) => {
    let save = savers.get(props);

    if (!save) {
        save = (saved) => props.saves?.push(saved as SavedBoard);
        savers.set(props, save);
    }

    return save;
};

const where = (rows: string[][][], id: string) => {
    for (const [r, row] of rows.entries()) {
        for (const [c, cell] of row.entries()) {
            if (cell.includes(id)) return [r, c, cell.indexOf(id)];
        }
    }

    return null;
};

test('a card lands on the line its placeholder held, and only it is quiet', async () => {
    const props: Props = {
        widgets: [card('a', 1)],
        coming: shown(comingAfter(comingAfter(NO_COMING, line, 2), stacking, 2)),
        // Too narrow for the second line's chart to join the first line's row.
        viewCols: 54,
    };
    const hook = ghostBoard(props);

    await hook.settle();

    const before = hook.result().slots;
    const stat0 = where(before.rows.rows, 'coming:2:s1.0');
    const chart1 = where(before.rows.rows, 'coming:2:s1.1');
    const last = where(before.rows.rows, 'coming:2:s2.2');

    assert.ok(stat0 && chart1 && last);

    // The key number lands in s1.0, the line chart's placeholder is taken
    // by a key number (another kind), and the last key number lands, in
    // the update that drops all three. Another card of the turn names no
    // placeholder.
    props.widgets = [
        card('a', 1),
        card('k', 2, 's1.0'),
        card('n', 2, 's1.1'),
        card('s', 2, 's2.2'),
        card('o', 2),
    ];
    props.coming = props.coming.filter((ghost) => ghost.id === 's2.0' || ghost.id === 's2.1');
    hook.result().bump(1);
    await hook.settle();

    const after = hook.result().slots;

    const order = after.rows.rows.flat(2);

    assert.deepEqual(where(after.rows.rows, 'k'), stat0);
    assert.deepEqual(order.slice(0, 3), ['a', 'k', 'n']);
    assert.ok(order.indexOf('s') < order.indexOf('o'));
    // A card of another kind is sized as its own kind, not as its outline was.
    assert.ok(Math.abs(after.rows.size['n']!.w - after.rows.size['k']!.w) <= 1);
    assert.ok(['k', 'n'].every((id) => after.claimed.has(id)));
    assert.equal(after.claimed.has('o'), false);
    // Each outline fades under the card that took its place.
    assert.deepEqual(
        after.ghosts
            .filter((ghost) => ghost.id.startsWith('s1.'))
            .map(({ id, leaving, col, row }) => [id, leaving, col, row]),
        [
            ['s1.0', true, after.slots['k']?.col, after.slots['k']?.row],
            ['s1.1', true, after.slots['n']?.col, after.slots['n']?.row],
        ],
    );
    hook.unmount();
});

test('a card naming a placeholder the board does not hold arrives as any card does', async () => {
    const props: Props = { widgets: [card('a', 1)], coming: [] };
    const hook = ghostBoard(props);

    await hook.settle();
    props.widgets = [card('a', 1), card('k', 2, 's1.0')];
    hook.result().bump(1);
    await hook.settle();

    const { rows, claimed, ghosts } = hook.result().slots;

    assert.deepEqual(rows.rows, [[['a'], ['k']]]);
    assert.equal(claimed.has('k'), false);
    assert.deepEqual(ghosts, []);
    hook.unmount();
});

test("a placeholder id a card of an earlier turn named stands again for a later turn's card", async () => {
    // Turn 1 drew `old` from step s1's first placeholder, and turn 2's line
    // announces placeholders under the same ids.
    const props: Props = { widgets: [card('old', 1, 's1.0')], coming: announced() };
    const hook = ghostBoard(props);

    await hook.settle();

    const stood = where(hook.result().slots.rows.rows, 'coming:2:s1.0');

    assert.ok(stood, "turn 2's outline stands");
    props.widgets = [card('old', 1, 's1.0'), card('k', 2, 's1.0')];
    props.coming = announced().filter((ghost) => ghost.id !== 's1.0');
    hook.result().bump(1);
    await hook.settle();
    assert.deepEqual(where(hook.result().slots.rows.rows, 'k'), stood);
    assert.deepEqual([...hook.result().slots.claimed], ['k']);
    hook.unmount();
});

test('a card that redraws a card in its place leaves its placeholder where it stood, and is redrawn', async () => {
    const props: Props = { widgets: [card('a', 1)], coming: announced() };
    const hook = ghostBoard(props);

    await hook.settle();

    const outline = hook.result().slots.ghosts.find((ghost) => ghost.id === 's1.0');

    assert.ok(outline);
    // The answer redraws `a` as `a2`, which names turn 2's first placeholder.
    props.widgets = [card('a2', 2, 's1.0')];
    props.replacedIds = { a2: 'a' };
    hook.result().bump(1);
    await hook.settle();

    const { rows, redrawn, claimed, ghosts } = hook.result().slots;

    assert.deepEqual(rows.rows, [[['a2'], ['coming:2:s1.1']]]);
    assert.deepEqual([...redrawn], ['a2']);
    assert.equal(claimed.size, 0);
    assert.deepEqual(
        ghosts
            .filter((ghost) => ghost.id === 's1.0')
            .map(({ leaving, col, row }) => [leaving, col, row]),
        [[true, outline.col, outline.row]],
    );
    hook.unmount();
});

test('a card lands in its placeholder in the update that takes the card beside it off', async () => {
    const props: Props = {
        widgets: [card('a', 1), card('b', 2)],
        coming: announced().filter((ghost) => ghost.id === 's1.0'),
    };
    const hook = ghostBoard(props);

    await hook.settle();

    assert.deepEqual(hook.result().slots.rows.rows, [[['a'], ['b'], ['coming:2:s1.0']]]);
    // Another tab's turn replaced `a` and `b` with cards this page never drew.
    props.widgets = [card('k', 2, 's1.0')];
    props.coming = [];
    hook.result().bump(1);
    await hook.settle();

    const { rows } = hook.result().slots;

    assert.deepEqual(rows.rows, [[['k']]]);
    assert.deepEqual(Object.keys(rows.size), ['k']);
    hook.unmount();
});

test('a turn whose placeholders change ids in one update keeps its place', async () => {
    // A running plan's planned placeholder for turn 2 stands between a card
    // of turn 1 and a note with no turn. Its drawing line then retires it
    // for the announced placeholders in one update.
    const running = comingAfter(NO_COMING, approved, 2);
    const planned = 'coming:2:planned:plan_01j9ze2k7c/s3';
    const note: Widget = { kind: 'text', id: 'text-1', title: 'Note', body: NOTE };
    const props: Props = {
        widgets: [card('a', 1), note],
        coming: shown(running),
    };
    const hook = ghostBoard(props);

    await hook.settle();
    assert.deepEqual(hook.result().slots.rows.rows, [[['a'], ['text-1'], [planned]]]);

    // The reader moves the note after the outline, in the same row.
    hook.result().slots.update((rows) =>
        moveTo(rows, 'text-1', { type: 'cell', row: 0, index: 2 }),
    );
    await hook.settle();
    assert.deepEqual(hook.result().slots.rows.rows, [[['a'], [planned], ['text-1']]]);

    props.coming = shown(comingAfter(running, line, 2));
    hook.result().bump(1);
    await hook.settle();
    assert.deepEqual(hook.result().slots.rows.rows, [
        [['a'], ['coming:2:s1.0'], ['text-1']],
        [['coming:2:s1.1']],
    ]);
    hook.unmount();
});

// The outline of turn 2's expected chart, and the state a line announcing
// `entries` leaves in its place. The harness's line announces a key number,
// then a line chart.
const searching = { ...line, step_id: 's0', tool: 'search', coming: undefined } as StudioFrame;
const guess = (frame = read<StudioFrame>('event-25-activity-step-expected-cards.json')) =>
    comingAfter(comingAfter(NO_COMING, frame, 2), searching, 2);
const batch = (entries: unknown[]) =>
    shown(comingAfter(guess(), { ...line, coming: entries } as StudioFrame, 2));
const [stat1, chart1] = (line as unknown as { coming: unknown[] }).coming;

test("an expected card's outline and what takes its place change only the line they join", async (t) => {
    timersOf(t);

    const note: Widget = { kind: 'text', id: 'text-1', title: 'Note', body: NOTE };
    // The first two charts fill a line, which the note's line follows.
    const held = [plot('a', 1), plot('b', 1), note];
    const cases: { name: string; change: Partial<Props>; lands: string[] }[] = [
        {
            name: 'a chart as expected',
            change: { coming: batch([chart1]) },
            lands: ['coming:2:s1.1'],
        },
        {
            name: 'a key number instead',
            change: { coming: batch([stat1]) },
            lands: ['coming:2:s1.0'],
        },
        {
            name: 'two cards',
            change: { coming: batch([chart1, stat1]) },
            lands: ['coming:2:s1.1', 'coming:2:s1.0'],
        },
        {
            name: 'a card no line announced',
            change: { widgets: [...held, card('c', 2)], coming: [] },
            lands: ['c'],
        },
        { name: 'no card', change: { coming: [] }, lands: [] },
    ];

    for (const { name, change, lands } of cases) {
        const props: Props = { widgets: held, coming: [], viewCols: 46 };
        const hook = ghostBoard(props);
        const rectOf = (id: string) => {
            const { slots, ghosts } = hook.result().slots;
            const at = slots[id] ?? ghosts.find((ghost) => ghost.key === id && !ghost.leaving)!;

            return [at.col, at.row, at.w, at.h];
        };
        const above = () => ['a', 'b'].map(rectOf);

        await hook.settle();

        const before = above();
        const alone = rectOf('text-1');
        const rows = hook.result().slots.rows.rows;

        assert.deepEqual(rows, [[['a'], ['b']], [['text-1']]], name);
        props.coming = shown(guess());
        hook.result().bump(1);
        await hook.settle();
        assert.deepEqual(
            hook.result().slots.rows.rows,
            [rows[0], [['text-1'], ['coming:2:expected.0']]],
            name,
        );
        assert.deepEqual(above(), before, name);

        const stood = hook.result().slots.ghosts[0]!;

        assert.ok(stood.expected, name);
        assert.equal(stood.col + stood.w, 46, `${name}: the line is full`);
        Object.assign(props, change);
        hook.result().bump(2);
        await hook.settle();
        t.mock.timers.tick(LAND_MS);
        await hook.settle();
        assert.deepEqual(
            hook.result().slots.rows.rows.flat(2),
            ['a', 'b', 'text-1', ...lands],
            name,
        );
        assert.deepEqual(above(), before, name);
        if (!lands.length) assert.deepEqual(rectOf('text-1'), alone, name);

        const { ghosts, claimed } = hook.result().slots;

        // The element that drew the outline draws the first announced card in
        // its place, or fades: under the card that landed, or with none.
        assert.deepEqual(
            ghosts
                .filter((ghost) => ghost.mark === stood.mark)
                .map(({ id, leaving, taken }) => [id, leaving, taken]),
            [
                change.coming?.length
                    ? [change.coming[0]!.id, false, false]
                    : ['expected.0', true, lands.length > 0],
            ],
            name,
        );
        assert.equal(
            ghosts.filter((ghost) => ghost.leaving).length,
            change.coming?.length ? 0 : 1,
            name,
        );
        // A chart as expected lands with nothing moving.
        if (name === 'a chart as expected') {
            assert.deepEqual(rectOf(lands[0]!), [stood.col, stood.row, stood.w, stood.h], name);
        }

        assert.deepEqual([...claimed], lands[0] === 'c' ? ['c'] : [], name);
        hook.unmount();
    }
});

test('a card that comes an update after its placeholder ended takes its place, and nothing else moves', async (t) => {
    timersOf(t);

    const line = (id: string): ComingCard => ({
        id,
        type: 'line_chart',
        title: '',
        turn: 1,
        stepId: 's',
    });
    const props: Props = {
        widgets: [],
        coming: ['w.0', 'w.1'].map(line),
        viewCols: 46,
    };
    const hook = ghostBoard(props);
    const step = async (change: Partial<Props>, n: number) => {
        Object.assign(props, change);
        hook.result().bump(n);
        await hook.settle();

        const { slots, ghosts } = hook.result().slots;

        return [...Object.values(slots), ...ghosts.filter((ghost) => !ghost.leaving)]
            .filter((each) => each.row === 0)
            .map(({ col, w }) => [col, w])
            .toSorted((a, b) => a[0]! - b[0]!);
    };

    await hook.settle();

    const stood = await step({}, 1);
    const cards = ['0', '1'].map((n) => plot(`c${n}`, 1, { placeholderId: `w.${n}` }));

    assert.equal(stood.length, 2);
    assert.deepEqual(await step({ coming: [line('w.1')] }, 2), stood);
    assert.deepEqual(await step({ widgets: cards.slice(0, 1) }, 3), stood);
    // The next batch is announced before the last card of this one is on the
    // canvas.
    assert.deepEqual(await step({ coming: [] }, 4), stood);
    assert.deepEqual(await step({ coming: [line('x.0')] }, 5), stood);
    assert.deepEqual(await step({ widgets: cards }, 6), stood);
    t.mock.timers.tick(LAND_MS);
    assert.deepEqual(await step({}, 7), stood);
    assert.deepEqual(hook.result().slots.rows.rows, [[['c0'], ['c1']], [['coming:1:x.0']]]);
    hook.unmount();
});

test("a running plan's outline takes the place of the waiting plan's, which ended an update before", async () => {
    const planned = (id: string): ComingCard => ({
        id: `planned:${id}`,
        type: null,
        title: 'Aid by year',
        turn: 2,
        stepId: id,
    });
    const props: Props = { widgets: [plot('a', 1)], coming: [planned('v1')], viewCols: 46 };
    const hook = ghostBoard(props);

    await hook.settle();

    for (const coming of [[], [planned('v2')]]) {
        props.coming = coming;
        hook.result().bump(coming.length + 1);
        await hook.settle();
    }

    assert.deepEqual(hook.result().slots.rows.rows, [[['a'], ['coming:2:planned:v2']]]);
    hook.unmount();
});

test('several expected cards hand over to the announced ones in order, and the drawing order holds', async (t) => {
    timersOf(t);

    const expecting = (count: number) =>
        shown(
            guess({
                ...read<StudioFrame>('event-25-activity-step-expected-cards.json'),
                expected_cards: Array.from({ length: count }, () => ({ type: 'stat_card' })),
            } as StudioFrame),
        );
    const marksOf = (ghosts: { id: string; mark: number; leaving: boolean }[]) =>
        ghosts.map(({ id, mark, leaving }) => [id, mark, leaving]);
    const step = async (from: number, to: unknown[]) => {
        const props: Props = { widgets: [], coming: expecting(from) };
        const hook = ghostBoard(props);

        await hook.settle();

        const stood = hook.result().slots.ghosts;

        assert.deepEqual(
            stood.map(({ order }) => order),
            Array.from({ length: from }, (_, index) => index),
        );
        props.coming = batch(to);
        hook.result().bump(1);
        await hook.settle();
        t.mock.timers.tick(LAND_MS);
        await hook.settle();

        const { ghosts } = hook.result().slots;

        hook.unmount();

        return { stood: stood.map(({ mark }) => mark), ghosts };
    };

    // Three that become one: the first is the card, and the rest leave.
    const fewer = await step(3, [chart1]);

    assert.deepEqual(marksOf(fewer.ghosts), [
        ['s1.1', fewer.stood[0], false],
        ['expected.1', fewer.stood[1], true],
        ['expected.2', fewer.stood[2], true],
    ]);

    // One that becomes two: the first is the card, and the next comes after.
    const more = await step(1, [stat1, chart1]);

    assert.deepEqual(marksOf(more.ghosts).slice(0, 1), [['s1.0', more.stood[0], false]]);
    assert.deepEqual(
        more.ghosts.map(({ id, order }) => [id, order]),
        [
            ['s1.0', 0],
            ['s1.1', 1],
        ],
    );
});

test('a question asked about a card gets no outline where that pushes rows down, and its cards arrive as without one', async () => {
    const widgets = [
        card('a', 1),
        { kind: 'text', id: 'text-1', title: 'Note', body: NOTE } as Widget,
    ];
    const rowsOf = async (anchor: string, h?: number) => {
        const props: Props = {
            widgets,
            coming: [],
            anchors: { 2: anchor },
            ...apart(['a', 'text-1'], h),
        };
        const hook = ghostBoard(props);

        await hook.settle();
        props.coming = shown(guess());
        hook.result().bump(1);
        await hook.settle();

        const expecting = hook.result().slots.rows.rows;

        props.coming = batch([stat1]);
        hook.result().bump(2);
        await hook.settle();

        const announcing = hook.result().slots.rows.rows;
        const outline = hook.result().slots.ghosts.find((ghost) => !ghost.leaving)!;

        assert.ok(outline.h <= 14, `the key number's outline stands ${outline.h} rows tall`);
        hook.unmount();

        return { expecting, announcing };
    };

    assert.deepEqual(await rowsOf('a'), {
        expecting: [[['a']], [['text-1']]],
        announcing: [[['a'], ['coming:2:s1.0']], [['text-1']]],
    });
    // Where the line keeps its height it pushes nothing down, so it stands.
    assert.deepEqual(await rowsOf('a', 12), {
        expecting: [[['a'], ['coming:2:expected.0']], [['text-1']]],
        announcing: [[['a'], ['coming:2:s1.0']], [['text-1']]],
    });
    assert.deepEqual(await rowsOf('text-1'), {
        expecting: [[['a']], [['text-1'], ['coming:2:expected.0']]],
        announcing: [[['a']], [['text-1'], ['coming:2:s1.0']]],
    });
});

test('an outline left out when it came stays out once the rows below its card go', async () => {
    const props: Props = {
        widgets: [card('a', 1), card('b', 3)],
        coming: shown(guess()),
        anchors: { 2: 'a' },
        ...apart(['a', 'b']),
    };
    const hook = ghostBoard(props);

    await hook.settle();
    assert.deepEqual(hook.result().slots.rows.rows, [[['a']], [['b']]]);
    props.widgets = [card('a', 1)];
    hook.result().bump(1);
    await hook.settle();
    assert.deepEqual(hook.result().slots.rows.rows, [[['a']]]);
    props.coming = batch([stat1]);
    hook.result().bump(2);
    await hook.settle();
    assert.deepEqual(hook.result().slots.rows.rows, [[['a'], ['coming:2:s1.0']]]);
    hook.unmount();
});

test("a turn's placeholders start after the card it was asked about, through its replacement and a plan's approval", async (t) => {
    timersOf(t);

    // Turn 2 asks about `a`, which a card change then redraws as `a2`.
    const note: Widget = { kind: 'text', id: 'text-1', title: 'Note', body: NOTE };
    const props: Props = {
        widgets: [card('a', 1), note],
        coming: [],
        anchors: { 2: 'a' },
        ...apart(['a', 'text-1']),
    };
    const hook = ghostBoard(props);
    const step = async (change: Partial<Props>, n: number) => {
        Object.assign(props, change);
        hook.result().bump(n);
        await hook.settle();

        return hook.result().slots.rows.rows;
    };

    await hook.settle();
    await step({ widgets: [card('a2', 1), note], replacedIds: { a2: 'a' } }, 1);

    // The waiting plan's outlines stand beside the replacement, above the note.
    assert.deepEqual(await step({ coming: announced() }, 2), [
        [['a2'], ['coming:2:s1.0'], ['coming:2:s1.1']],
        [['text-1']],
    ]);
    // On approval the turn has no placeholder for a moment, and the running
    // plan's outline stands where the waiting ones stood.
    await step({ coming: [] }, 3);
    t.mock.timers.tick(LAND_MS);
    assert.deepEqual(await step({}, 4), [[['a2']], [['text-1']]]);
    assert.deepEqual(await step({ coming: shown(comingAfter(NO_COMING, approved, 2)) }, 5), [
        [['a2'], ['coming:2:planned:plan_01j9ze2k7c/s3']],
        [['text-1']],
    ]);
    hook.unmount();
});

test('a card of another size than its outline stands as it would with no outline', async (t) => {
    timersOf(t);

    const wide: Widget = {
        kind: 'table',
        id: 't',
        title: 'Aid by donor',
        columns: ['Donor', 'Recipient', 'Purpose and sector', 'Channel', '2021', '2022', '2023'],
        rows: [
            [
                'Germany',
                'Kenya',
                'Basic health care',
                'Public sector institutions',
                '1,200',
                '1,300',
                '1,400',
            ],
        ],
        turn: 2,
        placeholderId: 'w.0',
    } as Widget;
    const cases: {
        name: string;
        type: ComingCard['type'];
        widget: Widget;
    }[] = [
        {
            name: 'a table whose columns need more than the outline',
            type: 'table',
            widget: wide,
        },
        {
            name: 'a key number in a chart outline',
            type: 'line_chart',
            widget: card('k', 2, 'w.0'),
        },
    ];

    for (const { name, type, widget } of cases) {
        const held = [card('a', 1), card('b', 1)];
        const props: Props = {
            widgets: held,
            coming: [{ id: 'w.0', type, title: '', turn: 2, stepId: 'w' }],
            viewCols: 54,
        };
        const hook = ghostBoard(props);

        await hook.settle();
        assert.deepEqual(hook.result().slots.rows.rows, [[['a'], ['b'], ['coming:2:w.0']]], name);

        const outline = hook.result().slots.ghosts[0]!;

        props.widgets = [...held, widget];
        props.coming = [];
        hook.result().bump(1);
        await hook.settle();

        const { rows: state, claimed, ghosts } = hook.result().slots;
        const corners = (of: typeof hook) => ['a', 'b', widget.id].map((id) => cornerOf(of, id));
        const bare: Props = { widgets: held, coming: [], viewCols: 54 };
        const alone = ghostBoard(bare);

        await alone.settle();
        bare.widgets = [...held, widget];
        alone.result().bump(1);
        await alone.settle();
        assert.deepEqual(state.rows, alone.result().slots.rows.rows, name);
        assert.deepEqual(corners(hook), corners(alone), name);
        alone.unmount();

        // The outline fades, under its card where the card took its place.
        const taken = claimed.has(widget.id);

        assert.deepEqual(
            ghosts.map((ghost) => [ghost.leaving, ghost.taken]),
            [[true, taken]],
            name,
        );
        if (!taken) {
            assert.deepEqual([ghosts[0]!.col, ghosts[0]!.row], [outline.col, outline.row], name);
        }

        t.mock.timers.tick(LEAVE_MS);
        await hook.settle();
        assert.deepEqual(hook.result().slots.ghosts, [], `${name}: the fade ends`);
        hook.unmount();
    }
});

// A chart of `categories` columns, whose vertical bars read at no less than a
// cell a category and some room.
const plot = (id: string, turn: number, more: object = {}): Widget =>
    ({
        kind: 'chart',
        chartType: 'line',
        id,
        title: 'Aid by donor',
        categories: ['2021', '2022', '2023'],
        series: [
            { label: 'Grants', values: [1, 2, 3] },
            { label: 'Loans', values: [3, 2, 1] },
        ],
        turn,
        ...more,
    }) as Widget;
const outlineOf = (
    id: string,
    type: ComingCard['type'],
    turn: number,
    more: Partial<ComingCard> = {},
): ComingCard => ({ id, type, title: '', turn, stepId: 's', ...more });
const cornerOf = (hook: ReturnType<typeof ghostBoard>, id: string) => {
    const { col, row, w } = hook.result().slots.slots[id]!;

    return [col, row, w];
};

test('a total and its breakdown land in their outlines, on one full, level line', async () => {
    const props: Props = {
        widgets: [],
        coming: [outlineOf('k', 'stat_card', 1), outlineOf('c', 'bar_chart', 1)],
        viewCols: 46,
    };
    const hook = ghostBoard(props);

    await hook.settle();

    const outlines = hook.result().slots.ghosts.map(({ col, row, w }) => [col, row, w]);
    const members = Array.from({ length: 7 }, (_, i) => `Member ${i}`);

    for (const widget of [
        { ...card('k', 1, 'k'), label: 'Total' } as Widget,
        plot('c', 1, {
            chartType: 'bar',
            horizontal: true,
            categories: members,
            series: [{ label: 'Aid', values: members.map(() => 1) }],
            placeholderId: 'c',
        }),
    ]) {
        props.widgets = [...props.widgets, widget];
        props.coming = props.coming.slice(1);
        hook.result().bump(props.widgets.length);
        await hook.settle();
    }

    const { slots } = hook.result().slots;

    assert.deepEqual([cornerOf(hook, 'k'), cornerOf(hook, 'c')], outlines);
    assert.equal(slots['c']!.col + slots['c']!.w, 46);
    assert.equal(slots['k']!.h, slots['c']!.h);
    hook.unmount();
});

test('a placeholder of no kind keeps the size and the line of the one it follows', async () => {
    const planned = (id: string) => outlineOf(`planned:${id}`, null, 2);
    const props: Props = {
        widgets: [plot('a', 1)],
        coming: [outlineOf('e', 'stat_card', 2, { expected: true })],
        viewCols: 46,
    };
    const hook = ghostBoard(props);
    const lay = () => {
        const { ghosts, rows } = hook.result().slots;
        const { col, row, w, h } = ghosts.find((ghost) => !ghost.leaving)!;

        return { card: cornerOf(hook, 'a'), outline: [col, row, w, h], lines: rows.rows.length };
    };

    await hook.settle();

    const before = lay();

    assert.equal(before.lines, 1);

    for (const id of ['s1', 'p/s1']) {
        props.coming = [planned(id)];
        hook.result().bump(id.length);
        await hook.settle();
        assert.deepEqual(lay(), before, id);
    }

    // A placeholder of a known kind takes its own size there.
    props.coming = [outlineOf('c', 'line_chart', 2)];
    hook.result().bump(9);
    await hook.settle();
    assert.notDeepEqual(lay(), before);
    hook.unmount();
});

test('a card that needs more than its outline has its line packed again, once', async () => {
    const years = Array.from({ length: 24 }, (_, i) => `${2000 + i}`);
    const wide: Widget[] = [
        {
            kind: 'table',
            id: 'w',
            title: 'Aid by donor',
            columns: ['Country', 'Grants', 'Loans', 'Humanitarian aid', 'Debt relief', 'Private'],
            rows: [['Democratic Republic of Congo', ...Array(5).fill('1,234,567.89')]],
            turn: 1,
            placeholderId: 'p.0',
        } as Widget,
        plot('w', 1, {
            chartType: 'bar',
            categories: years,
            series: [{ label: 'Aid', values: years.map(() => 1) }],
            placeholderId: 'p.0',
        }),
    ];

    for (const widget of wide) {
        for (const viewCols of [61, 50, 46]) {
            const label = `${widget.kind} at ${viewCols}`;
            const first = outlineOf('p.0', widget.kind === 'table' ? 'table' : 'bar_chart', 1);
            const props: Props = {
                widgets: [],
                coming: [first, outlineOf('p.1', 'stat_card', 1)],
                viewCols,
            };
            const hook = ghostBoard(props);

            await hook.settle();
            Object.assign(props, { widgets: [card('k', 1, 'p.1')], coming: [first] });
            hook.result().bump(1);
            await hook.settle();

            Object.assign(props, { widgets: [widget, ...props.widgets], coming: [] });
            hook.result().bump(2);
            await hook.settle();

            const { min } = widthRange(widget, resolveCardView(widget, undefined).view);
            const [col, row, w] = cornerOf(hook, 'w');
            const beside = cornerOf(hook, 'k');

            assert.deepEqual([col, row], [0, 0], label);
            assert.ok(w! >= min, `${label}: ${w} cells`);
            // Its own measurement leaves both where they are.
            hook.result().slots.fitCard('w', {
                rows: 20,
                width: w!,
                settled: true,
                shaped: true,
                flex: { min: 15, max: 24, ideal: 20 },
            });
            await hook.settle();
            assert.deepEqual(cornerOf(hook, 'w'), [col, row, w], label);
            assert.deepEqual(cornerOf(hook, 'k'), beside, label);
            hook.unmount();
        }
    }
});

test("a card on another line than its turn's outline is new, and the outline fades where it stood", async () => {
    const held = [plot('a', 1), plot('b', 1)];
    const props: Props = {
        widgets: held,
        coming: [
            outlineOf('expected', 'stat_card', 2, {
                expected: true,
                sought: true,
                title: 'Official development assistance from the Group of Seven, in grant equivalents',
            }),
        ],
        viewCols: 56,
    };
    const hook = ghostBoard(props);

    await hook.settle();

    const outline = hook.result().slots.ghosts[0]!;

    assert.equal(outline.row, 0);
    Object.assign(props, { widgets: [...held, plot('n', 2)], coming: [] });
    hook.result().bump(1);
    await hook.settle();

    const { ghosts, claimed } = hook.result().slots;

    assert.ok(cornerOf(hook, 'n')[1]! > 0);
    assert.equal(claimed.size, 0);
    assert.deepEqual(
        ghosts.map(({ leaving, col, row }) => [leaving, col, row]),
        [[true, outline.col, 0]],
    );
    hook.unmount();
});

test('a card the reader widened keeps the next card off its line', async () => {
    const props: Props = { widgets: [card('a', 1)], coming: [] };
    const hook = ghostBoard(props);

    await hook.settle();
    hook.result().slots.update((rows) => setWidth(rows, 'a', 20));
    await hook.settle();
    props.widgets = [card('a', 1), card('b', 2)];
    hook.result().bump(1);
    await hook.settle();
    assert.deepEqual(hook.result().slots.rows.rows, [[['a']], [['b']]]);
    hook.unmount();
});

test('Gather is offered only when the cards of a question stand apart in reading order', async () => {
    const hook = ghostBoard({
        widgets: [card('a', 1), card('b', 2), card('c', 2), card('d', 3)],
        coming: [],
    });
    const canGather = () => hook.result().slots.actions.canGather(['b', 'c']);

    await hook.settle();
    assert.deepEqual(hook.result().slots.rows.rows, [[['a'], ['b'], ['c'], ['d']]]);
    assert.equal(canGather(), false);

    hook.result().slots.update((rows) => moveTo(rows, 'b', { type: 'row', index: 0 }));
    await hook.settle();
    assert.equal(canGather(), true);
    assert.equal(hook.result().slots.actions.gather(['b', 'c']), 'changed');
    await hook.settle();
    assert.equal(canGather(), false);
    hook.unmount();
});

test('a save while placeholders stand holds no placeholder and no hole, and outlines alone write none', async () => {
    const props: Props = { widgets: [card('a', 1)], coming: [], saves: [] };
    const hook = ghostBoard(props);

    await hook.settle();

    const plain = props.saves!.length;

    props.coming = announced();
    hook.result().bump(1);
    await hook.settle();

    const outlined = props.saves!.length;

    // A card of a later turn lands after the outlines.
    props.widgets = [card('a', 1), card('b', 3)];
    hook.result().bump(2);
    await hook.settle();

    const saved = props.saves!.at(-1)!;

    assert.equal(outlined, plain);
    assert.equal(props.saves!.length, plain + 1);
    assert.deepEqual(saved.order, [[['a']], [['b']]]);
    assert.equal(saved.layout['b']?.row, hook.result().slots.rows.size['a']!.h + 1);

    // The outlines leaving writes nothing.
    props.coming = [];
    hook.result().bump(3);
    await hook.settle();
    assert.equal(props.saves!.length, plain + 1);
    hook.unmount();
});

test('Tidy drops a size the reader set, a second press finds it tidy, and Undo restores it', async () => {
    const props: Props = {
        widgets: [card('a', 1), card('b', 2), card('c', 3)],
        coming: [],
        viewCols: 46,
    };
    const hook = ghostBoard(props);

    await hook.settle();
    hook.result().slots.update((rows) =>
        setHeight(
            fit(setWidth(rows, 'a', 26), 'a', {
                rows: 8,
                width: 26,
                settled: true,
                shaped: false,
                flex: { min: 8, max: 13, ideal: 8 },
            }),
            'a',
            12,
        ),
    );
    await hook.settle();

    const before = hook.result().slots.rows;

    assert.deepEqual([before.size['a']?.w, before.size['a']?.pad], [26, 4]);
    assert.equal(hook.result().slots.actions.tidy(), 'changed');
    await hook.settle();

    const { rows, size } = hook.result().slots.rows;

    assert.deepEqual(rows, [[['a'], ['b'], ['c']]]);
    assert.equal(size['a']?.pad, undefined);
    assert.deepEqual(
        ['a', 'b', 'c'].map((id) => size[id]?.w),
        [15, 15, 14],
    );
    assert.equal(hook.result().slots.actions.tidy(), 'unchanged');

    assert.equal(hook.result().slots.actions.undo(), 'changed');
    await hook.settle();
    assert.deepEqual(hook.result().slots.rows, before);
    hook.unmount();
});

test('Undo after Tidy gives back the height a card wider than the view was drawn at', async () => {
    const hook = ghostBoard({
        widgets: [plot('w', 1), card('k', 1)],
        coming: [],
        viewCols: 30,
        initialLayout: {
            w: { col: 0, row: 0, w: 34, h: 10 },
            k: { col: 0, row: 20, w: 14, h: 8 },
        },
        initialOrder: [[['w']], [['k']]],
    });

    await hook.settle();
    // Drawn at 30 cells, the chart needs 18 rows. It reports once for a width.
    hook.result().slots.fitCard('w', {
        rows: 18,
        width: 30,
        settled: true,
        shaped: true,
        flex: { min: 15, max: 22, ideal: 18 },
    });
    await hook.settle();

    const drawn = () => {
        const { w, k } = hook.result().slots.slots;

        return [w!.w, w!.h, k!.row];
    };

    assert.deepEqual(drawn(), [30, 18, 19]);
    assert.equal(hook.result().slots.actions.tidy(), 'changed');
    await hook.settle();
    assert.equal(hook.result().slots.rows.size['w']?.w, 30);
    assert.equal(hook.result().slots.actions.undo(), 'changed');
    await hook.settle();
    assert.equal(hook.result().slots.rows.size['w']?.w, 34);
    assert.deepEqual(drawn(), [30, 18, 19]);
    hook.unmount();
});

test('Undo leaves out an expected outline that would move a card, for the rest of its turn', async () => {
    const charts = ['a', 'b', 'c'].map((id) => plot(id, 1));
    // The cards it would have moved go after Undo, or in the same update.
    for (const together of [false, true]) {
        const props: Props = {
            widgets: charts,
            coming: [],
            viewCols: 61,
            anchors: { 2: 'a' },
            initialLayout: Object.fromEntries(
                charts.map(({ id }, i) => [id, { col: 0, row: 21 * i, w: i < 2 ? 28 : 22, h: 20 }]),
            ),
            initialOrder: charts.map(({ id }) => [[id]]),
        };
        const hook = ghostBoard(props);
        const corners = () => charts.map(({ id }) => cornerOf(hook, id));

        await hook.settle();

        const before = corners();

        assert.equal(hook.result().slots.actions.tidy(), 'changed');
        await hook.settle();
        props.coming = [outlineOf('expected', 'line_chart', 2, { expected: true })];
        hook.result().bump(1);
        await hook.settle();
        assert.equal(hook.result().slots.ghosts.length, 1);

        assert.equal(hook.result().slots.actions.undo(), 'changed');

        if (!together) {
            await hook.settle();
            assert.deepEqual(corners(), before);
            assert.deepEqual(hook.result().slots.ghosts, []);
        }

        props.widgets = charts.slice(0, 1);
        hook.result().bump(2);
        await hook.settle();
        assert.deepEqual(hook.result().slots.rows.rows, [[['a']]]);
        hook.unmount();
    }
});

test('a board saved with a chart held under its least width opens with every card where it stood', async () => {
    const years = Array.from({ length: 24 }, (_, i) => `${2000 + i}`);
    const bars = plot('w', 1, {
        chartType: 'bar',
        categories: years,
        series: [{ label: 'Aid', values: years.map(() => 1) }],
    });
    const layout = { w: { col: 0, row: 0, w: 22, h: 20 }, k: { col: 23, row: 0, w: 14, h: 8 } };
    const widthsOf = async (initialOrder: string[][][]) => {
        const hook = ghostBoard({
            widgets: [bars, card('k', 1)],
            coming: [],
            initialLayout: layout,
            initialOrder,
        });

        await hook.settle();

        const corners = [cornerOf(hook, 'w'), cornerOf(hook, 'k')];

        hook.unmount();

        return corners;
    };

    assert.deepEqual(await widthsOf([[['w'], ['k']]]), [
        [0, 0, 22],
        [23, 0, 14],
    ]);
    // With no card after it, it stands as it was left too.
    assert.deepEqual((await widthsOf([[['k'], ['w']]]))[0], [15, 0, 22]);
});

test('a card the saved rows do not name opens at its saved size', async () => {
    const { initialLayout } = apart(['a', 'b'], 9);
    const hook = ghostBoard({
        widgets: [card('a', 1), card('b', 1)],
        coming: [],
        initialLayout,
        initialOrder: [[['a']]],
    });

    await hook.settle();

    const { rows, size } = hook.result().slots.rows;

    assert.deepEqual(rows.flat(2), ['a', 'b']);
    assert.deepEqual([size['b']?.w, size['b']?.h], [14, 9]);
    hook.unmount();
});

test('on a phone every card and outline fills the column, a fading one too', async () => {
    // Its title and legend leave its plot little of the height a key number of
    // another question is raised to, so the packer narrows it.
    const tall = plot('c', 2, {
        title: 'Aid by donor, as the donors reported it to the OECD in 2024',
    });
    const note: Widget = { kind: 'text', id: 'n', title: 'Note', body: 'Read this.' };
    const props: Props = {
        widgets: [{ ...card('a', 1), label: 'Aid' } as Widget, tall, note],
        coming: announced(),
        viewCols: 21,
        column: true,
    };
    const hook = ghostBoard(props);
    const drawn = () => {
        const { slots, ghosts } = hook.result().slots;

        return {
            ...Object.fromEntries(Object.entries(slots).map(([id, slot]) => [id, slot.w])),
            ...Object.fromEntries(ghosts.map((ghost) => [ghost.id, ghost.w])),
        };
    };
    const all = { a: 21, n: 21, c: 21, 's1.0': 21, 's1.1': 21 };

    await hook.settle();
    assert.deepEqual(drawn(), all);
    // Their own widths are narrower, so a wider view still packs by those.
    assert.ok(['n', 'c'].every((id) => hook.result().slots.rows.size[id]!.w < 21));

    Object.assign(props, { widgets: [], coming: [] });
    hook.result().bump(1);
    await hook.settle();
    assert.equal(hook.result().slots.slots['a']?.leaving, true);
    assert.deepEqual(drawn(), all);
    hook.unmount();
});

test('on a phone a chart keeps the width the reader gave it, and a sparkline its own', async () => {
    const props: Props = {
        widgets: [plot('c', 1), plot('s', 1, { series: [{ label: 'Aid', values: [1, 2, 3] }] })],
        coming: [],
        viewCols: 21,
        column: true,
    };
    const hook = ghostBoard(props);
    const widths = () => ['c', 's'].map((id) => hook.result().slots.slots[id].w);

    await hook.settle();
    assert.deepEqual(widths(), [21, 21]);

    for (const [id, w] of [
        ['c', 17],
        ['s', SPARK_W],
    ] as const) {
        hook.result().slots.update((rows) => setWidth(rows, id, w));
        await hook.settle();
    }
    assert.deepEqual(widths(), [17, SPARK_W]);
    hook.unmount();
});

test("a key number's outline in the place of a chart's stands at its own height", async () => {
    const props: Props = {
        widgets: [plot('a', 1), plot('b', 1)],
        coming: [outlineOf('e', 'line_chart', 2, { expected: true })],
        viewCols: 46,
    };
    const hook = ghostBoard(props);
    const heightOf = (type: ComingCard['type']) =>
        hook.result().slots.ghosts.find((ghost) => ghost.type === type && !ghost.leaving)!.h;

    await hook.settle();

    const own = ghostSpan({ type: 'stat_card', title: '' }).h;

    assert.ok(heightOf('line_chart') > own);
    props.coming = [outlineOf('s', 'stat_card', 2)];
    hook.result().bump(1);
    await hook.settle();
    assert.equal(heightOf('stat_card'), own);
    hook.unmount();
});

test('a card too short for the line its outline held has that line packed again', async () => {
    // A table's outline stands taller than a two-line key number is raised.
    const coming = announced().map((ghost) =>
        ghost.type === 'stat_card' ? ghost : { ...ghost, type: 'table' as const },
    );
    const props: Props = { widgets: [], coming, viewCols: 46 };
    const hook = ghostBoard(props);

    await hook.settle();

    const [key, table] = props.coming.map((ghost) => `coming:2:${ghost.id}`);

    assert.deepEqual(hook.result().slots.rows.rows, [[[key], [table]]]);

    props.widgets = [{ ...card('k', 2, 's1.0'), label: 'Aid' } as Widget];
    props.coming = props.coming.slice(1);
    hook.result().bump(1);
    await hook.settle();
    assert.deepEqual(hook.result().slots.rows.rows, [[['k']], [[table]]]);
    hook.unmount();
});

test('a card gives way while the reader widens the one beside it, and takes its width back', async () => {
    const props: Props = { widgets: [plot('a', 1), plot('b', 1)], coming: [], viewCols: 46 };
    const hook = ghostBoard(props);
    const lay = () => ['a', 'b'].map((id) => cornerOf(hook, id));
    const widen = async (w: number) => {
        hook.result().slots.update((rows) => setWidth(rows, 'a', w));
        await hook.settle();
    };

    await hook.settle();

    const before = lay();

    await widen(26);
    assert.deepEqual(lay(), [
        [0, 0, 26],
        [27, 0, 19],
    ]);
    await widen(before[0]![2]!);
    assert.deepEqual(lay(), before);
    await widen(26);
    hook.result().slots.settle();
    await hook.settle();
    await widen(20);
    assert.deepEqual(lay()[1], [21, 0, 19], 'once let go it keeps the width it gave way to');
    hook.unmount();
});

test('Tidy packs a placeholder as its card, and finds nothing on a board just filled', async () => {
    const props: Props = { widgets: [card('a', 2)], coming: announced(), viewCols: 56 };
    const hook = ghostBoard(props);
    const right = () => Math.max(...hook.result().slots.ghosts.map((ghost) => ghost.col + ghost.w));

    await hook.settle();
    assert.equal(right(), 56);
    assert.equal(hook.result().slots.actions.tidy(), 'unchanged');

    hook.result().slots.update((rows) => setWidth(rows, 'a', 12));
    await hook.settle();
    assert.ok(right() < 56);
    assert.equal(hook.result().slots.actions.tidy(), 'changed');
    await hook.settle();
    assert.equal(right(), 56);
    // Gather waits while its turn has placeholders standing.
    assert.equal(hook.result().slots.actions.canGather(['a']), false);
    hook.unmount();
});

test('a new view width packs every line but the reader’s, in one change', async () => {
    const props: Props = {
        widgets: [plot('a', 1), plot('b', 1), plot('c', 1), plot('d', 1)],
        coming: [],
        viewCols: 63,
    };
    const hook = ghostBoard(props);
    const corners = () => ['a', 'b', 'c', 'd'].map((id) => cornerOf(hook, id));

    await hook.settle();
    hook.result().slots.update((rows) => moveTo(rows, 'd', { type: 'row', index: 9 }));
    await hook.settle();

    const wide = corners();

    props.viewCols = 46;
    hook.result().bump(1);
    // The rows are drawn at the width they were packed for until they are packed.
    assert.deepEqual(corners(), wide);
    await hook.settle();

    const { rows, size } = hook.result().slots.rows;

    assert.deepEqual(rows, [[['a'], ['b']], [['c']], [['d']]]);
    assert.equal(size['a']!.w + size['b']!.w + 1, 46);
    assert.equal(size['d']!.w, wide[3]![2]);
    hook.unmount();
});

test('an outline arriving after Tidy keeps Undo, which keeps the outline, and its card lands in it', async () => {
    // Key numbers of turns 1 and 2 on rows of their own, which Tidy merges
    // into one row, so the running turn's outlines land beside them there.
    const props: Props = {
        widgets: [card('a', 1), card('b', 2)],
        coming: [],
        viewCols: 64,
        ...apart(['a', 'b']),
    };
    const hook = ghostBoard(props);
    // The same board with no Tidy, where the outlines land beside the card of
    // their turn.
    const plain = ghostBoard({ ...props, coming: announced() });
    const rectsOf = (ids: string[]) =>
        ids.map((id) => {
            const { col, row, w, h } = hook.result().slots.slots[id]!;

            return { col, row, w, h };
        });

    await hook.settle();

    const before = rectsOf(['a', 'b']);

    assert.equal(hook.result().slots.actions.tidy(), 'changed');
    await hook.settle();
    assert.notDeepEqual(rectsOf(['a', 'b']), before);

    props.coming = announced();
    hook.result().bump(1);
    await hook.settle();
    assert.equal(hook.result().slots.canUndo, true);

    assert.equal(hook.result().slots.actions.undo(), 'changed');
    await hook.settle();

    const undone = hook.result().slots;
    const keys = undone.rows.rows.flat(2).filter((id) => id.startsWith('coming:'));

    await plain.settle();
    assert.deepEqual(rectsOf(['a']), before.slice(0, 1));
    assert.deepEqual(cornerOf(hook, 'b'), cornerOf(plain, 'b'));
    assert.deepEqual(keys, ['coming:2:s1.0', 'coming:2:s1.1']);
    assert.deepEqual(undone.rows.rows, plain.result().slots.rows.rows);
    assert.deepEqual(
        undone.ghosts.map(({ id, leaving }) => [id, leaving]),
        [
            ['s1.0', false],
            ['s1.1', false],
        ],
    );

    const outline = where(undone.rows.rows, 'coming:2:s1.0');

    props.widgets = [card('a', 1), card('b', 2), card('k', 2, 's1.0')];
    props.coming = announced().filter((ghost) => ghost.id !== 's1.0');
    hook.result().bump(2);
    await hook.settle();
    assert.deepEqual(where(hook.result().slots.rows.rows, 'k'), outline);
    assert.deepEqual([...hook.result().slots.claimed], ['k']);
    hook.unmount();
    plain.unmount();
});

test("a reader's change to a card's rows ends Undo, marks the card and keeps the tidied rows", async () => {
    // Key numbers of turns 1 and 2 on rows of their own, which Tidy merges.
    const hook = ghostBoard({
        widgets: [card('a', 1), card('b', 2)],
        coming: [],
        viewCols: 64,
        ...apart(['a', 'b']),
    });

    await hook.settle();
    assert.equal(hook.result().slots.actions.tidy(), 'changed');
    await hook.settle();
    assert.equal(hook.result().slots.canUndo, true);

    const tidied = hook.result().slots.rows;

    hook.result().slots.claimSize('a');
    await hook.settle();
    assert.equal(hook.result().slots.canUndo, false);
    assert.deepEqual(hook.result().slots.rows.rows, tidied.rows);
    assert.equal(hook.result().slots.rows.size['a']?.mine, 'sized');
    assert.equal(hook.result().slots.actions.undo(), 'unchanged');
    hook.unmount();
});

test('a replacement on the board before the save loads takes the saved card place, size, pad and mark', async () => {
    const props: Props = {
        widgets: [card('a2', 1), card('b', 1), card('c', 2)],
        coming: [],
        replacedIds: { a2: 'a' },
        initialLayout: {
            a: { col: 0, row: 0, w: 20, h: 11 },
            b: { col: 20, row: 0, w: 14, h: 11 },
            c: { col: 0, row: 11, w: 22, h: 14 },
        },
        initialOrder: [[['a'], ['b']], [['c']]],
        initialPads: { a: 3 },
        initialMine: { a: 'moved' },
    };
    const hook = ghostBoard(props);

    await hook.settle();

    const { slots, rows } = hook.result().slots;

    assert.deepEqual(where(rows.rows, 'a2'), [0, 0, 0]);
    assert.deepEqual(where(rows.rows, 'b'), [0, 1, 0]);
    assert.deepEqual(where(rows.rows, 'c'), [1, 0, 0]);
    assert.equal(slots['a2']?.w, 20);
    assert.equal(slots['a2']?.h, 11);
    assert.equal(rows.size['a2']?.pad, 3);
    assert.equal(rows.size['a2']?.mine, 'moved');
    hook.unmount();
});

test('a placeholder takes the place of one whose cards are overdue, which leaves nothing behind', async (t) => {
    timersOf(t);

    const planned = outlineOf('planned:v1', null, 2);
    const props: Props = { widgets: [card('a', 1)], coming: [planned] };
    const hook = ghostBoard(props);
    const step = async (change: Partial<Props>, n: number) => {
        Object.assign(props, change);
        hook.result().bump(n);
        await hook.settle();
    };

    await hook.settle();
    await step({ coming: [] }, 1);
    // A card of another turn starts the wait for overdue placeholders again.
    t.mock.timers.tick(LAND_MS - 50);
    await step({ widgets: [card('a', 1), card('b', 1)] }, 2);
    t.mock.timers.tick(LAND_MS - 50);
    await step({ coming: [outlineOf('s9.0', 'line_chart', 2)] }, 3);

    assert.deepEqual(
        hook.result().slots.ghosts.map(({ key, leaving }) => [key, leaving]),
        [['coming:2:s9.0', false]],
    );
    hook.unmount();
});

test('every drop leaves the board as its preview drew it', async () => {
    const widgets = [
        plot('c1', 1),
        plot('c2', 1),
        card('k1', 2),
        plot('c3', 2),
        card('k2', 3),
        plot('c4', 3),
    ];
    let repacked = 0;

    for (const { viewCols, column } of [
        { viewCols: 46, column: false },
        { viewCols: 70, column: false },
        { viewCols: 20, column: true },
    ]) {
        const open = async () => {
            const hook = ghostBoard({ widgets, coming: [], viewCols, column });

            await hook.settle();

            return hook;
        };
        const first = await open();
        const { rows, height, drawnColumn } = first.result().slots;

        for (const { id } of widgets) {
            const targets = new Map<string, DropTarget>();

            for (let row = 0; row < height + 2; row += 2) {
                for (let col = 0; col < viewCols; col += 4) {
                    const target = column
                        ? columnTarget(rows, id, { col, row }, null, viewCols, drawnColumn)
                        : dragTarget(rows, id, { col, row }, null, viewCols);

                    assert.ok(target);
                    targets.set(JSON.stringify(target), target);
                }
            }

            for (const [name, target] of targets) {
                const hook = await open();
                const drop = (state: RowsState) => moveTo(state, id, target);
                const { preview, update } = hook.result().slots;
                const shown = preview(drop);

                update(drop);
                await hook.settle();

                const after = hook.result().slots;
                const rects = Object.fromEntries(
                    Object.entries(after.slots).map(([card, { col, row, w, h }]) => [
                        card,
                        { col, row, w, h },
                    ]),
                );
                const label = `${id} to ${name} at ${viewCols}`;

                assert.deepEqual(shown, { rects, height: after.height }, label);

                const alone = rectsOf(drop(rows), viewCols, { column: drawnColumn });

                repacked += Number(!isDeepStrictEqual(alone, shown));
                hook.unmount();
            }
        }

        first.unmount();
    }

    // The boards hold drops that change more than the place of the card.
    assert.ok(repacked > 20, `${repacked}`);
});

test('a reload keeps the marks the reader made, and claims no line the packer laid', async () => {
    // A lone chart, which the packer widens past its start width to fill the
    // line, and which the widths alone would name the reader's.
    const opened = async (props: Props) => {
        const saves: SavedBoard[] = [];
        const hook = ghostBoard({ viewCols: 34, saves, ...props });

        await hook.settle();

        return { hook, saves };
    };
    const reopened = async (
        widgets: Widget[],
        { layout, order, pads, mine }: Partial<SavedBoard>,
    ) =>
        opened({
            widgets,
            coming: [],
            initialLayout: layout,
            initialOrder: order,
            initialPads: pads,
            initialMine: mine,
        });
    const marks = ({ hook }: Awaited<ReturnType<typeof opened>>) =>
        Object.entries(hook.result().slots.rows.size)
            .filter(([, size]) => size.mine)
            .map(([id, size]) => [id, size.mine]);

    const lone = [plot('c', 1)];
    const packed = await opened({ widgets: lone, coming: [] });
    const laid = packed.saves.at(-1)!;

    assert.equal(laid.layout['c']?.w, 34);
    assert.deepEqual(laid.mine, {});

    const again = await reopened(lone, laid);

    assert.deepEqual(marks(again), []);

    // A save without the field has the marks read from its widths.
    const { layout, order, pads } = laid;
    const guessed = await reopened(lone, { layout, order, pads });

    assert.deepEqual(marks(guessed), [['c', 'sized']]);

    const pair = [plot('a', 1), plot('b', 2)];
    const theirs = await opened({ widgets: pair, coming: [] });

    theirs.hook.result().slots.update((rows) => setWidth(rows, 'a', 24));
    await theirs.hook.settle();
    theirs.hook.result().slots.update((rows) => moveTo(rows, 'b', { type: 'row', index: 0 }));
    await theirs.hook.settle();

    const kept = theirs.saves.at(-1)!;

    assert.deepEqual(kept.mine, { a: 'sized', b: 'moved' });

    const reload = await reopened(pair, kept);

    assert.deepEqual(Object.fromEntries(marks(reload)), kept.mine);

    for (const { hook } of [packed, again, guessed, theirs, reload]) {
        hook.unmount();
    }
});

test('a board and its reopened copy answer a new view width the same way', async () => {
    const note = (id: string, turn: number): Widget =>
        ({ kind: 'text', id, title: 'Note', body: NOTE, turn }) as Widget;
    const notes = [note('n1', 1), note('n2', 1)];
    const mixed = [card('k', 1), plot('c1', 1), plot('c2', 2), note('n1', 2), plot('c3', 3)];
    const below = (id: string, index: number) => (rows: RowsState) =>
        moveTo(rows, id, { type: 'row', index });
    const cases: {
        name: string;
        widgets: Widget[];
        from: number;
        acts?: ((rows: RowsState) => RowsState)[];
        // The rows at 80 cells, where the case names them.
        wide?: string[][][];
    }[] = [
        {
            name: 'two notes put on separate rows stay there',
            widgets: notes,
            from: 60,
            acts: [below('n2', 1)],
            wide: [[['n1']], [['n2']]],
        },
        {
            name: 'two notes nobody moved share a line',
            widgets: notes,
            from: 20,
            wide: [[['n1'], ['n2']]],
        },
        {
            name: 'a chart the packer widened shares a line again',
            widgets: [plot('c1', 1), plot('c2', 1)],
            from: 34,
            wide: [[['c1'], ['c2']]],
        },
        { name: 'nothing moved', widgets: mixed, from: 46 },
        { name: 'a moved card', widgets: mixed, from: 46, acts: [below('c2', 0)] },
        {
            name: 'a sized card',
            widgets: mixed,
            from: 46,
            acts: [(rows) => setWidth(rows, 'c1', 30)],
        },
        {
            name: 'a card moved beside others, and one sized',
            widgets: mixed,
            from: 60,
            acts: [
                (rows) => moveTo(rows, 'c3', { type: 'cell', row: 0, index: 1 }),
                (rows) => setWidth(rows, 'c2', 20),
            ],
        },
    ];

    for (const { name, widgets, from, acts = [], wide } of cases) {
        for (const viewCols of [28, 36, 54, 80]) {
            const live: Props = { widgets, coming: [], viewCols: from, saves: [] };
            const board = ghostBoard(live);

            await board.settle();

            for (const act of acts) {
                board.result().slots.update(act);
                board.result().slots.settle();
                await board.settle();
            }

            const { layout, order, pads, mine } = live.saves!.at(-1)!;
            const copy: Props = {
                widgets,
                coming: [],
                viewCols: from,
                initialLayout: layout,
                initialOrder: order,
                initialPads: pads,
                initialMine: mine,
            };
            const reopened = ghostBoard(copy);

            await reopened.settle();

            const resized = async (props: Props, hook: typeof board) => {
                props.viewCols = viewCols;
                hook.result().bump(1);
                await hook.settle();

                const { rows, slots } = hook.result().slots;

                return {
                    rows: rows.rows,
                    places: Object.fromEntries(
                        Object.entries(slots).map(([id, { col, row, w, h }]) => [
                            id,
                            [col, row, w, h],
                        ]),
                    ),
                };
            };
            const stood = await resized(live, board);
            const label = `${name}, at ${viewCols}`;

            assert.deepEqual(await resized(copy, reopened), stood, label);

            if (wide && viewCols === 80) {
                assert.deepEqual(stood.rows, wide, label);
            }

            board.unmount();
            reopened.unmount();
        }
    }
});

test('a card that comes in an outline is marked as landing while its wipe runs, and not after', async (t) => {
    timersOf(t);

    const props: Props = { widgets: [], coming: [outlineOf('k', 'stat_card', 1)] };
    const hook = ghostBoard(props);
    const landing = () => Object.keys(hook.result().slots.landing);

    await hook.settle();
    props.widgets = [card('k1', 1, 'k')];
    props.coming = [];
    hook.result().bump(1);
    await hook.settle();
    assert.deepEqual(landing(), ['k1']);

    // Another card's coming does not hold the first one's mark.
    t.mock.timers.tick(WIPE_MS - 100);
    props.widgets = [...props.widgets, card('k2', 2, 'x')];
    hook.result().bump(2);
    await hook.settle();
    assert.deepEqual(landing(), ['k1', 'k2']);
    t.mock.timers.tick(100);
    await hook.settle();
    assert.deepEqual(landing(), ['k2']);
    t.mock.timers.tick(WIPE_MS);
    await hook.settle();
    assert.deepEqual(landing(), []);
    assert.ok(hook.result().slots.slots['k1']);
    hook.unmount();
});

test('a card’s landing mark lasts for its whole wipe after a render that takes long', async (t) => {
    timersOf(t);

    let spent = 0;
    let slow = 0;

    t.mock.method(performance, 'now', () => Date.now() + spent);

    // Each render reads the anchors, and takes `slow` ms.
    const props: Props = {
        widgets: [],
        coming: [outlineOf('k', 'stat_card', 1)],
        get anchors() {
            spent += slow;

            return undefined;
        },
    };
    const hook = ghostBoard(props);
    const landing = () => Object.keys(hook.result().slots.landing);

    await hook.settle();
    slow = 200;
    props.widgets = [card('k1', 1, 'k')];
    props.coming = [];
    hook.result().bump(1);
    await hook.settle();
    slow = 0;
    t.mock.timers.tick(WIPE_MS - 50);
    await hook.settle();
    assert.deepEqual(landing(), ['k1']);
    t.mock.timers.tick(50);
    await hook.settle();
    assert.deepEqual(landing(), []);
    hook.unmount();
});
