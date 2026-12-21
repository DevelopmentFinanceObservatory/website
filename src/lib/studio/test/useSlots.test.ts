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
import { after, before, type TestContext, test } from 'node:test';

import { build } from 'esbuild';

import { LEAVE_MS } from '../../../components/organisms/Studio/canvas/layout.ts';
import {
    fit,
    moveTo,
    setHeight,
    setWidth,
} from '../../../components/organisms/Studio/canvas/rows.ts';
import type { useSlots as UseSlots } from '../../../components/organisms/Studio/canvas/useSlots.ts';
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
    assert.deepEqual(
        hook.result().slots.ghosts.map((ghost) => [ghost.id, ghost.leaving]),
        [
            ['s1.0', true],
            ['s1.1', true],
        ],
    );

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
const announced = (): readonly ComingCard[] => shown(comingAfter(NO_COMING, line, 2));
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
const card = (id: string, turn: number, placeholderId?: string): Widget =>
    ({
        kind: 'key_number',
        id,
        label: id,
        value: '1',
        turn,
        ...(placeholderId && { placeholderId }),
    }) as Widget;

type Props = {
    widgets: Widget[];
    coming: readonly ComingCard[];
    saves?: { order: string[][][]; layout: Record<string, { row: number }> }[];
    viewCols?: number;
    column?: boolean;
    anchors?: Record<number, string>;
    replacedIds?: Record<string, string>;
    initialLayout?: Record<string, { col: number; row: number; w: number; h: number }>;
    initialOrder?: string[][][];
    initialPads?: Record<string, number>;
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
        save = (saved) => props.saves?.push(saved as NonNullable<Props['saves']>[number]);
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

test('a card lands in the row, cell and stack place its placeholder held, and only it is quiet', async () => {
    const props: Props = {
        widgets: [card('a', 1)],
        coming: shown(comingAfter(comingAfter(NO_COMING, line, 2), stacking, 2)),
        // Too narrow for the second line's chart to join the first line's row.
        viewCols: 50,
    };
    const hook = ghostBoard(props);

    await hook.settle();

    const before = hook.result().slots;
    const stat0 = where(before.rows.rows, 'coming:2:s1.0');
    const chart1 = where(before.rows.rows, 'coming:2:s1.1');
    const stacked = where(before.rows.rows, 'coming:2:s2.2');
    const chartRect = before.ghosts.find((ghost) => ghost.id === 's1.1');

    assert.ok(stat0 && chart1 && chartRect);
    assert.deepEqual(stacked, [1, 1, 1]);

    // The key number lands in s1.0, the line chart's placeholder is taken
    // by a key number (another kind), and the stacked key number lands, in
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

    assert.deepEqual(where(after.rows.rows, 'k'), stat0);
    assert.deepEqual(where(after.rows.rows, 'n'), chart1);
    assert.deepEqual(where(after.rows.rows, 's'), stacked);
    // A card of another kind takes its own spawn size in the place.
    assert.deepEqual(
        [after.slots['n']?.col, after.slots['n']?.row],
        [chartRect.col, chartRect.row],
    );
    assert.notEqual(after.rows.size['n']?.w, chartRect.w);
    assert.deepEqual([...after.claimed].toSorted(), ['k', 'n', 's']);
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

test('a turn whose placeholders change ids in one update keeps its place', async () => {
    // A running plan's planned placeholder for turn 2 stands between a card
    // of turn 1 and a note with no turn. Its drawing line then retires it
    // for the announced placeholders in one update.
    const running = comingAfter(NO_COMING, approved, 2);
    const planned = 'coming:2:planned:plan_01j9ze2k7c/s3';
    const note: Widget = { kind: 'text', id: 'text-1', title: 'Note', body: '' };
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
const guess = () =>
    comingAfter(NO_COMING, read<StudioFrame>('event-25-activity-step-expected-card.json'), 2);
const batch = (entries: unknown[]) =>
    shown(comingAfter(guess(), { ...line, coming: entries } as StudioFrame, 2));
const [stat1, chart1] = (line as unknown as { coming: unknown[] }).coming;

test("an expected card's outline and what takes its place move no card on the canvas", async () => {
    const note: Widget = { kind: 'text', id: 'text-1', title: 'Note', body: '' };
    const held = [card('a', 1), card('b', 1), note];
    const outline = 'coming:2:expected';
    const cases: {
        name: string;
        change: Partial<Props>;
        row: string[][] | null;
        sameSize?: boolean;
    }[] = [
        {
            name: 'a chart as expected',
            change: { coming: batch([chart1]) },
            row: [['coming:2:s1.1']],
            sameSize: true,
        },
        {
            name: 'a key number instead',
            change: { coming: batch([stat1]) },
            row: [['coming:2:s1.0']],
            sameSize: false,
        },
        {
            name: 'two cards',
            change: { coming: batch([chart1, stat1]) },
            row: [['coming:2:s1.1'], ['coming:2:s1.0']],
            sameSize: true,
        },
        {
            name: 'a card no line announced',
            change: { widgets: [...held, card('c', 2)], coming: [] },
            row: [['c']],
        },
        { name: 'no card', change: { coming: [] }, row: null },
    ];

    for (const { name, change, row, sameSize } of cases) {
        const props: Props = { widgets: held, coming: [] };
        const hook = ghostBoard(props);
        const places = () =>
            held.map(({ id }) => {
                const { col, row: top, w, h } = hook.result().slots.slots[id]!;

                return [id, col, top, w, h];
            });

        await hook.settle();

        const before = places();
        const rows = hook.result().slots.rows.rows;

        props.coming = shown(guess());
        hook.result().bump(1);
        await hook.settle();
        assert.deepEqual(hook.result().slots.rows.rows, [...rows, [[outline]]], name);
        assert.deepEqual(places(), before, name);

        const stood = hook.result().slots.ghosts[0]!;

        assert.ok(stood.expected, name);
        Object.assign(props, change);
        hook.result().bump(2);
        await hook.settle();
        assert.deepEqual(hook.result().slots.rows.rows, row ? [...rows, row] : rows, name);
        assert.deepEqual(places(), before, name);

        const { ghosts, slots, claimed } = hook.result().slots;

        // The outline fades, and the first card stands at its corner.
        assert.deepEqual(
            ghosts.filter((ghost) => ghost.leaving).map(({ id, expected }) => [id, expected]),
            [['expected', true]],
            name,
        );

        if (row) {
            const first = row[0]![0]!;
            const at = slots[first] ?? ghosts.find((ghost) => ghost.key === first)!;

            assert.deepEqual([at.col, at.row], [stood.col, stood.row], name);

            if (sameSize !== undefined) {
                assert.equal(at.w === stood.w && at.h === stood.h, sameSize, name);
            }
        }

        assert.deepEqual([...claimed], row?.[0]?.[0] === 'c' ? ['c'] : [], name);
        hook.unmount();
    }
});

test('a question asked about a card gets no outline where that pushes rows down, and its cards arrive as without one', async () => {
    const widgets = [
        card('a', 1),
        { kind: 'text', id: 'text-1', title: 'Note', body: '' } as Widget,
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

        hook.unmount();

        return { expecting, announcing };
    };

    assert.deepEqual(await rowsOf('a'), {
        expecting: [[['a']], [['text-1']]],
        announcing: [[['a'], ['coming:2:s1.0']], [['text-1']]],
    });
    // Beside a card as tall as the outline it moves nothing, so it stands.
    assert.deepEqual(await rowsOf('a', 20), {
        expecting: [[['a'], ['coming:2:expected']], [['text-1']]],
        announcing: [[['a'], ['coming:2:s1.0']], [['text-1']]],
    });
    assert.deepEqual(await rowsOf('text-1'), {
        expecting: [[['a']], [['text-1'], ['coming:2:expected']]],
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

test("a turn's placeholders start after the card it was asked about, through its replacement and a plan's approval", async () => {
    // Turn 2 asks about `a`, which a card change then redraws as `a2`.
    const note: Widget = { kind: 'text', id: 'text-1', title: 'Note', body: '' };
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
    assert.deepEqual(await step({ coming: [] }, 3), [[['a2']], [['text-1']]]);
    assert.deepEqual(await step({ coming: shown(comingAfter(NO_COMING, approved, 2)) }, 4), [
        [['a2'], ['coming:2:planned:plan_01j9ze2k7c/s3']],
        [['text-1']],
    ]);
    hook.unmount();
});

test("a card of another size than its outline fits the line, and is the outline's card only in its place", async (t) => {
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
        rows: string[][][];
        stays: boolean;
    }[] = [
        {
            name: 'a table whose columns need more than the outline',
            type: 'table',
            widget: wide,
            rows: [[['a'], ['b']], [['t']]],
            stays: false,
        },
        {
            name: 'a key number in a chart outline',
            type: 'line_chart',
            widget: card('k', 2, 'w.0'),
            rows: [[['a'], ['b'], ['k']]],
            stays: true,
        },
    ];

    for (const { name, type, widget, rows, stays } of cases) {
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

        const { rows: state, slots, claimed, ghosts } = hook.result().slots;
        const { col, row, w } = slots[widget.id]!;

        assert.deepEqual(state.rows, rows, name);
        assert.ok(col + w <= 54, `${name}: ends at ${col + w}`);
        assert.deepEqual([...claimed], stays ? [widget.id] : [], name);
        // The outline fades where it stood, and only under a card in its place.
        assert.deepEqual(
            ghosts.map((ghost) => [ghost.leaving, ghost.taken, ghost.col, ghost.row]),
            [[true, stays, outline.col, outline.row]],
            name,
        );

        if (!stays) {
            assert.deepEqual([col, row], [0, slots['a']!.h + 1], name);

            // It stands where it would with no outline.
            const bare: Props = { widgets: held, coming: [], viewCols: 54 };
            const alone = ghostBoard(bare);

            await alone.settle();
            bare.widgets = [...held, widget];
            alone.result().bump(1);
            await alone.settle();
            assert.deepEqual(alone.result().slots.slots[widget.id], slots[widget.id], name);
            alone.unmount();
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

test('a card that reads wider than its outline moves no card that landed after the outline', async () => {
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

            const stood = cornerOf(hook, 'k');

            Object.assign(props, { widgets: [widget, ...props.widgets], coming: [] });
            hook.result().bump(2);
            await hook.settle();
            assert.deepEqual(cornerOf(hook, 'k'), stood, label);
            assert.deepEqual(cornerOf(hook, 'w'), [0, 0, 22], label);

            // Its own measurement and a later arrival leave both as they are.
            hook.result().slots.fitCard('w', {
                rows: 20,
                width: 22,
                settled: true,
                shaped: true,
                flex: { min: 15, max: 24, ideal: 20 },
            });
            await hook.settle();
            props.widgets = [...props.widgets, card('later', 2)];
            hook.result().bump(3);
            await hook.settle();
            assert.deepEqual(cornerOf(hook, 'k'), stood, label);
            assert.deepEqual(cornerOf(hook, 'w'), [0, 0, 22], label);
            hook.unmount();
        }
    }
});

test("a card placed away from its turn's outline is new, and the outline fades where it stood", async () => {
    const held = [plot('a', 1), plot('b', 1)];
    const props: Props = {
        widgets: held,
        coming: [outlineOf('expected', 'stat_card', 2, { expected: true, sought: true })],
        viewCols: 61,
    };
    const hook = ghostBoard(props);

    await hook.settle();

    const outline = hook.result().slots.ghosts[0]!;

    assert.deepEqual([outline.col, outline.row], [46, 0]);
    Object.assign(props, { widgets: [...held, plot('n', 2)], coming: [] });
    hook.result().bump(1);
    await hook.settle();

    const { ghosts, claimed } = hook.result().slots;

    assert.deepEqual(cornerOf(hook, 'n').slice(0, 2), [0, 21]);
    assert.equal(claimed.size, 0);
    assert.deepEqual(
        ghosts.map(({ leaving, col, row }) => [leaving, col, row]),
        [[true, 46, 0]],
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

    // A card of a later turn lands below the outlines.
    props.widgets = [card('a', 1), card('b', 3)];
    hook.result().bump(2);
    await hook.settle();

    const { slots } = hook.result().slots;
    const saved = props.saves!.at(-1)!;

    assert.equal(outlined, plain);
    assert.equal(props.saves!.length, plain + 1);
    assert.deepEqual(saved.order, [[['a']], [['b']]]);
    assert.ok(slots['b']!.row > slots['a']!.row + slots['a']!.h + 1, 'the outlines stand between');
    assert.equal(saved.layout['b']?.row, slots['a']!.h + 1);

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

test('on a phone a key number, its outline and a note fill the column, a fading one too', async () => {
    const note: Widget = { kind: 'text', id: 'n', title: 'Note', body: 'Read this.' };
    const props: Props = {
        widgets: [card('a', 1), note],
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
    const all = { a: 21, n: 21, 's1.0': 21, 's1.1': 21 };

    await hook.settle();
    assert.deepEqual(drawn(), all);
    assert.equal(hook.result().slots.rows.size['a']?.w, 14);

    Object.assign(props, { widgets: [], coming: [] });
    hook.result().bump(1);
    await hook.settle();
    assert.equal(hook.result().slots.slots['a']?.leaving, true);
    assert.deepEqual(drawn(), all);
    hook.unmount();
});

test('Tidy with a placeholder standing leaves its width alone', async () => {
    // At 56 columns the key number and the two outlines share a row with
    // little to spare, so Tidy widens the key number to fill it.
    const props: Props = { widgets: [card('a', 2)], coming: announced(), viewCols: 56 };
    const hook = ghostBoard(props);

    await hook.settle();

    const widths = () =>
        Object.fromEntries(hook.result().slots.ghosts.map((ghost) => [ghost.id, ghost.w]));
    const before = widths();
    const start = hook.result().slots.rows.size['a']!.w;

    assert.equal(hook.result().slots.actions.tidy(), 'changed');
    await hook.settle();
    assert.ok(hook.result().slots.rows.size['a']!.w > start, 'the card widens');
    assert.deepEqual(widths(), before);
    // Gather waits while its turn has placeholders standing.
    assert.equal(hook.result().slots.actions.canGather(['a']), false);
    hook.unmount();
});

test("Tidy stacks a key number's placeholder beside a tall card as arrival does", async () => {
    // A chart's outline and a key number's outline of turn 2, then two key
    // numbers of turn 3 on the row below. The four do not fit side by side at
    // 54 columns. The key number's outline is small, so Tidy stacks it and the
    // first key number beside the chart's outline, and all four share a row.
    const props: Props = {
        widgets: [],
        coming: [
            { id: 'c.0', type: 'line_chart', title: '', turn: 2, stepId: 'c' },
            { id: 'c.1', type: 'stat_card', title: '', turn: 2, stepId: 'c' },
        ],
        viewCols: 54,
    };
    const hook = ghostBoard(props);

    await hook.settle();
    props.widgets = [card('a', 3), card('b', 3)];
    hook.result().bump(1);
    await hook.settle();
    assert.equal(hook.result().slots.actions.tidy(), 'changed');
    await hook.settle();
    assert.deepEqual(hook.result().slots.rows.rows, [
        [['coming:2:c.0'], ['coming:2:c.1', 'a'], ['b']],
    ]);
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
    // The same board with no Tidy, where the outlines land by the arrival
    // rule beside the card of their turn.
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
    assert.deepEqual(rectsOf(['a', 'b']), before);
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

test("a reader's change that moves no row ends Undo and keeps the tidied rows", async () => {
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

    hook.result().slots.endUndo();
    await hook.settle();
    assert.equal(hook.result().slots.canUndo, false);
    assert.equal(hook.result().slots.rows, tidied);
    assert.equal(hook.result().slots.actions.undo(), 'unchanged');
    hook.unmount();
});

test('a replacement on the board before the save loads takes the saved card place, size and pad', async () => {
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
    hook.unmount();
});
