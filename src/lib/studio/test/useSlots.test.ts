/**
 * `useSlots`, driven through hookRuntime.ts: a card's fit and an arrival
 * that start in the same task both survive, and unmount clears the prune
 * timer of a card still fading. The hook is bundled with
 * `react` aliased to hookRuntime.ts and `@` to `src`.
 */
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { after, before, type TestContext, test } from 'node:test';

import { build } from 'esbuild';

import { LEAVE_MS } from '../../../components/organisms/Studio/canvas/layout.ts';
import type { useSlots as UseSlots } from '../../../components/organisms/Studio/canvas/useSlots.ts';
import type { Widget } from '../../chat/widgets.ts';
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
    shapes: { ratios: {}, pitches: {} },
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

const board = (props: { widgets: Widget[] }) =>
    renderHook(() => {
        const [, bump] = useState(0);

        return { bump, slots: useSlots({ ...fixed, widgets: props.widgets }) };
    });

test('a card taken off fades and is pruned, and unmount clears a pending prune', async (t) => {
    const { pending } = timersOf(t);
    const props = { widgets: [stat('a'), stat('b')] };
    const hook = board(props);

    await hook.settle();

    // Card b comes off the canvas and is pruned once its sync's timer fires.
    props.widgets = [stat('a')];
    hook.result().bump(1);
    await hook.settle();
    assert.equal(hook.result().slots.slots['b']?.leaving, true);

    t.mock.timers.tick(LEAVE_MS);
    await hook.settle();
    assert.deepEqual(Object.keys(hook.result().slots.slots), ['a']);

    // A timer still pending at unmount is cleared there.
    props.widgets = [];
    hook.result().bump(2);
    await hook.settle();
    assert.ok(pending.size > 0);
    hook.unmount();
    assert.equal(pending.size, 0);
});
