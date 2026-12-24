/**
 * The canvas's grip resize (`useCardResize`) and card drag (`useCardDrag`),
 * driven through hookRuntime.ts with stand-in pointer events and a frame
 * loop the test steps by hand. The hooks are bundled with esbuild, with
 * `react` aliased to hookRuntime.ts and `@` to `src`.
 */
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { after, before, test } from 'node:test';

import { build } from 'esbuild';

import type { useCardDrag as UseCardDrag } from '../../../components/organisms/Studio/canvas/useCardDrag.ts';
import type { useCardResize as UseCardResize } from '../../../components/organisms/Studio/canvas/useCardResize.ts';
import {
    type Column,
    fit,
    rectsOf,
    remove,
    rowsFromOrder,
    type RowsState,
    saveOf,
    shownHeight,
} from '../../../components/organisms/Studio/canvas/rows.ts';
import type { ChartWidget } from '../../chat/widgets.ts';
import type { renderHook as RenderHook } from './hookRuntime.ts';

const REPO = join(import.meta.dirname, '../../../..');

let out: string;
let useCardResize: typeof UseCardResize;
let useCardDrag: typeof UseCardDrag;
let renderHook: typeof RenderHook;

// The frame callbacks the hooks have asked for, run by `frames`.
let queued: ((time: number) => void)[] = [];
let clock = 0;

const frames = (count: number) => {
    for (let i = 0; i < count; i += 1) {
        const run = queued;

        queued = [];
        clock += 16;
        run.forEach((callback) => callback(clock));
    }
};

const listeners = new Map<string, ((event: unknown) => void)[]>();

before(async () => {
    out = await mkdtemp(join(tmpdir(), 'canvas-gestures-'));

    const file = join(out, 'canvasGestures.mjs');

    await build({
        stdin: {
            contents: [
                "export { useCardResize } from '@/components/organisms/Studio/canvas/useCardResize';",
                "export { useCardDrag } from '@/components/organisms/Studio/canvas/useCardDrag';",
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

    ({ useCardResize, useCardDrag, renderHook } = await import(pathToFileURL(file).href));

    Object.assign(globalThis, {
        requestAnimationFrame: (callback: (time: number) => void) => {
            queued.push(callback);

            return queued.length;
        },
        cancelAnimationFrame: () => undefined,
        window: {
            addEventListener: (type: string, listener: (event: unknown) => void) => {
                listeners.set(type, [...(listeners.get(type) ?? []), listener]);
            },
            removeEventListener: (type: string, listener: (event: unknown) => void) => {
                listeners.set(
                    type,
                    (listeners.get(type) ?? []).filter((held) => held !== listener),
                );
            },
            getSelection: () => null,
        },
    });
});

after(async () => {
    await rm(out, { recursive: true, force: true });
});

const CELL = 10;

// 24 vertical bars, which read at 30 cells.
const BARS: ChartWidget = {
    kind: 'chart',
    id: 'bars',
    chartType: 'bar',
    title: 'Bars',
    categories: Array.from({ length: 24 }, (_, at) => `c${at}`),
    series: [{ label: 'Value', values: Array.from({ length: 24 }, (_, at) => at) }],
};

const noBoard = { current: null };

// A card box as cardPress.ts reads it: the press lands on the box itself,
// which carries `data-draggable`.
const cardBox = (rect: { left: number; top: number }) => {
    const box = {
        closest: (selector: string) => (selector === '[data-card-box]' ? box : null),
        hasAttribute: (name: string) => name === 'data-draggable',
        tagName: 'DIV',
        clientWidth: 0,
        clientHeight: 0,
        scrollWidth: 0,
        scrollHeight: 0,
        setPointerCapture: () => undefined,
        getBoundingClientRect: () => rect,
    };

    return box;
};

const pointer = (x: number, y: number, box = cardBox({ left: 0, top: 0 })) => ({
    button: 0,
    buttons: 1,
    pointerId: 1,
    pointerType: 'mouse',
    clientX: x,
    clientY: y,
    target: box,
    currentTarget: box,
    preventDefault: () => undefined,
    stopPropagation: () => undefined,
});

// A press event stands in for React's PointerEvent, which the handlers read
// only through the fields `pointer` sets.
type Press = Parameters<ReturnType<ReturnType<typeof UseCardResize>['startResize']>>[0];

const asPress = (event: ReturnType<typeof pointer>) => event as unknown as Press;

test("a chart that fills a phone's column resizes from the size it is drawn at", () => {
    const flex = { min: 10, max: 36, ideal: 18 };
    const cols = 22;
    let state: RowsState = {
        rows: [[['bars']]],
        size: { bars: { w: 19, h: 15, flex, shaped: true } },
        drawn: { bars: { rows: 18, width: cols, settled: true, shaped: true, flex } },
    };
    const hook = renderHook(() =>
        useCardResize({
            boardRef: noBoard,
            CELL,
            f: 1,
            rows: state,
            cols,
            update: (change) => {
                state = change(state);
            },
            settle: () => undefined,
            height: 40,
            column: () => true,
        }),
    );
    const card = { widget: BARS, view: 'chart-bar' as const, widthOnly: false, noted: false };

    hook.result().startResize('bars', card)(asPress(pointer(100, 100)));
    hook.result().moveResize(asPress(pointer(100, 150)));
    hook.result().endResize();
    assert.equal(state.size.bars.w, cols);
    assert.equal(state.size.bars.ask, 18 + 5);
    hook.unmount();
});

test('a resize on a view narrower than the card minimum keeps the drawn width and asks the height there', () => {
    // BARS reads at 30 cells, wider than a 22-cell phone view, so
    // the card is drawn at 22 and its last report there is in `drawn`.
    const flex = { min: 10, max: 36, ideal: 18 };
    const cols = 22;
    let state: RowsState = {
        rows: [[['bars']]],
        size: { bars: { w: 30, h: 20, flex, shaped: true } },
        drawn: { bars: { rows: 18, width: cols, settled: true, shaped: true, flex } },
    };
    const update = (change: (rows: RowsState) => RowsState) => {
        state = change(state);
    };
    let settled = 0;
    const settle = () => {
        settled += 1;
    };
    const hook = renderHook(() =>
        useCardResize({
            boardRef: noBoard,
            CELL,
            f: 1,
            rows: state,
            cols,
            update,
            settle,
            height: 40,
        }),
    );
    const card = { widget: BARS, view: 'chart-bar' as const, widthOnly: false, noted: false };

    hook.result().startResize('bars', card)(asPress(pointer(100, 100)));
    hook.result().moveResize(asPress(pointer(100, 150)));
    assert.equal(settled, 0, 'the lines it broke are packed at release');
    hook.result().endResize();
    assert.equal(settled, 1);

    // The card answers the ask only at the width it is drawn at.
    assert.equal(rectsOf(state, cols).rects.bars.w, state.size.bars.w);
    assert.equal(state.size.bars.w, cols);
    assert.equal(state.size.bars.ask, 23);

    state = fit(state, 'bars', {
        rows: 23,
        width: cols,
        settled: true,
        shaped: true,
        flex,
        asked: 23,
    });

    assert.equal(shownHeight(state.size.bars), 23);
    assert.deepEqual(
        { w: saveOf(state, cols).layout.bars.w, h: saveOf(state, cols).layout.bars.h },
        { w: cols, h: 23 },
    );
    hook.unmount();
});

test("a card that fills a phone's column has no grip unless its height can change", () => {
    const loaded = rowsFromOrder(['k', 'c'], [[['k'], ['c']]], {
        k: { w: 14, h: 8 },
        c: { w: 19, h: 20 },
    });
    const state = {
        ...loaded,
        size: { ...loaded.size, c: { ...loaded.size.c, shaped: true } },
    };
    const grips = (column?: Column) => {
        const hook = renderHook(() =>
            useCardResize({
                boardRef: noBoard,
                CELL,
                f: 1,
                rows: state,
                cols: 22,
                update: () => undefined,
                settle: () => undefined,
                height: 40,
                column,
            }),
        );
        const { canResize } = hook.result();

        hook.unmount();

        return ['k', 'c'].filter(canResize);
    };

    assert.deepEqual(
        grips(() => true),
        ['c'],
    );
    assert.deepEqual(grips(), ['k', 'c']);
});

test('the grip of a card that fills the column follows what the card reported at the width on show', () => {
    const flex = { min: 10, max: 36, ideal: 18 };
    const at = (own: boolean | undefined, width: number, shown: boolean) => {
        const state: RowsState = {
            rows: [[['c']]],
            size: { c: { w: 19, h: 15, flex, shaped: own } },
            drawn: { c: { rows: 18, width, settled: true, shaped: shown, flex } },
        };
        const hook = renderHook(() =>
            useCardResize({
                boardRef: noBoard,
                CELL,
                f: 1,
                rows: state,
                cols: 21,
                update: () => undefined,
                settle: () => undefined,
                height: 40,
                column: () => true,
            }),
        );
        const { canResize } = hook.result();

        hook.unmount();

        return canResize('c');
    };

    assert.equal(at(undefined, 21, true), true);
    assert.equal(at(false, 21, true), true);
    assert.equal(at(true, 21, false), false);
    // A report from another width says nothing of this one.
    assert.equal(at(false, 30, true), false);
});

test('a resize ends when its grip leaves the page, as a phone turned or the card removed takes it', async () => {
    const turned: Column = (id) => id === 'k';

    for (const gone of ['turned', 'removed']) {
        let column: Column = false;
        let state = rowsFromOrder(['k'], [[['k']]], { k: { w: 14, h: 8 } });
        const hook = renderHook(() =>
            useCardResize({
                boardRef: noBoard,
                CELL,
                f: 1,
                rows: state,
                cols: 46,
                update: (change) => {
                    state = change(state);
                },
                settle: () => undefined,
                height: 40,
                column,
            }),
        );
        const card = {
            widget: { kind: 'key_number', id: 'k', label: 'Aid', value: '1' } as const,
            view: null,
            widthOnly: false,
            noted: false,
        };

        hook.result().startResize('k', card)(asPress(pointer(100, 100)));
        await hook.settle(2);
        assert.equal(hook.result().floor, 40, gone);

        if (gone === 'turned') column = turned;
        else state = remove(state, 'k');

        hook.rerender();
        await hook.settle(2);
        assert.equal(hook.result().floor, null, gone);

        // A late move changes no width, and no frame is asked for again.
        const left = state;

        hook.result().moveResize(asPress(pointer(160, 100)));
        frames(1);
        assert.equal(queued.length, 0, gone);
        assert.equal(state, left, gone);
        hook.unmount();
    }
});

test('a held card aims afresh when the rows change under it', async () => {
    const cols = 46;
    const sizes = { a: { w: 20, h: 10 }, b: { w: 20, h: 10 }, c: { w: 20, h: 10 } };
    let state = rowsFromOrder(['a', 'b', 'c'], [[['a']], [['b']], [['c']]], sizes);
    const update = (change: (rows: RowsState) => RowsState) => {
        state = change(state);
    };
    const hook = renderHook(() =>
        useCardDrag({
            boardRef: noBoard,
            CELL,
            f: 1,
            slots: Object.fromEntries(
                Object.entries(rectsOf(state, cols).rects).map(([id, rect]) => [
                    id,
                    { ...rect, z: 0, widget: { ...BARS, id } },
                ]),
            ),
            rows: state,
            cols,
            update,
            raise: () => undefined,
            widgetIds: new Set(Object.keys(state.size)),
        }),
    );
    const held = rectsOf(state, cols).rects.c;
    const box = cardBox({ left: held.col * CELL, top: held.row * CELL });
    const grabX = held.col * CELL + 50;
    const grabY = held.row * CELL + 50;

    // Lifted, then held over the left third of b: before b in its row.
    hook.result().startDrag('c')(asPress(pointer(grabX, grabY, box)));
    listeners.get('pointermove')?.forEach((listener) => listener(pointer(grabX, grabY - 10, box)));
    hook.result().moveDrag(asPress(pointer(grabX, grabY - 130, box)));
    frames(120);
    await hook.settle(2);

    assert.deepEqual(hook.result().drag?.target, { type: 'cell', row: 1, index: 0 });

    // a leaves while c is held. Row 1 of the rows without c is gone, and the
    // point lies below b, so before any frame runs the board previews a new
    // row there and the drop lands in it.
    state = remove(state, 'a');
    hook.rerender();
    await hook.settle(2);

    assert.deepEqual(hook.result().drag?.target, { type: 'row', index: 1 });

    hook.result().endDrag(true)();

    assert.deepEqual(state.rows, [[['b']], [['c']]]);
    hook.unmount();
});
