import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';

import { BARS, readSketch, TREND } from '../../../components/organisms/Studio/canvas/sketch.ts';

type Box = { left: number; top: number; width: number; height: number };

const boxed = ({ left, top, width, height }: Box) => ({
    getBoundingClientRect: () => ({
        left,
        top,
        width,
        height,
        right: left + width,
        bottom: top + height,
    }),
});

// The page, holding one outline whose shown sketch has `parts` by selector.
const page = (
    t: TestContext,
    outline: Box,
    parts: Record<string, Box[]>,
    { reduced = false } = {},
) => {
    const partsOf = (selector: string) =>
        Object.entries(parts)
            .filter(([kind]) => selector.includes(`[data-sketch="${kind}"]`))
            .flatMap(([, boxes]) => boxes.map(boxed));
    const element = {
        ...boxed(outline),
        querySelector: (selector: string) => partsOf(selector)[0] ?? null,
        querySelectorAll: partsOf,
    };
    const globals = {
        window: { matchMedia: () => ({ matches: reduced }) },
        document: { querySelectorAll: () => [element] },
    };

    for (const [name, value] of Object.entries(globals)) {
        const held = Object.getOwnPropertyDescriptor(globalThis, name);

        Object.defineProperty(globalThis, name, { value, configurable: true });
        t.after(() => {
            if (held) {
                Object.defineProperty(globalThis, name, held);
            } else {
                Reflect.deleteProperty(globalThis, name);
            }
        });
    }
};

const OUTLINE = { left: 100, top: 50, width: 400, height: 300 };
const canvas = boxed({ left: 120, top: 90, width: 360, height: 200 }) as unknown as HTMLElement;

test('a line starts at the height its sketch draws at the same x', (t) => {
    const trend = { left: 116, top: 122, width: 300, height: 100 };

    page(t, OUTLINE, { line_chart: [trend] });

    const edge = readSketch(canvas, 'line');

    assert.ok(edge);

    // The path is drawn in a box of 100 by 100 that stretches to the sketch.
    for (const point of TREND.slice(1).split('L')) {
        const [x, y] = point.split(' ').map(Number) as [number, number];

        assert.ok(Math.abs(edge(trend.left + x * 3) - (trend.top + y)) < 0.5, point);
    }

    assert.equal(readSketch(canvas, 'ranking'), null, 'the sketch is of another kind');
});

test('a ranking’s bars start at the ends of the sketched bars, and between two of them', (t) => {
    const bars = BARS.map((length, index) => ({
        left: 200,
        top: 100 + index * 40,
        width: length,
        height: 10,
    }));

    page(t, OUTLINE, { bar_chart: bars });

    const edge = readSketch(canvas, 'ranking');

    assert.ok(edge);
    BARS.forEach((length, index) => assert.equal(edge(105 + index * 40), 200 + length));
    assert.equal(edge(125), 200 + (BARS[0] + BARS[1]) / 2);
    // Above the first and below the last, the nearest one.
    assert.deepEqual([edge(0), edge(900)], [200 + BARS[0], 200 + BARS.at(-1)!]);
});

test('a chart with no outline under it, or under reduced motion, takes over from no sketch', (t) => {
    const trend = { left: 116, top: 122, width: 300, height: 100 };

    page(t, { ...OUTLINE, left: 900 }, { line_chart: [trend] });
    assert.equal(readSketch(canvas, 'line'), null);

    page(t, OUTLINE, { line_chart: [trend] }, { reduced: true });
    assert.equal(readSketch(canvas, 'line'), null);
});
