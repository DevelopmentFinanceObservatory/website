/**
 * The options and plugins chartSetup.ts gives a ranking, laid out by Chart.js
 * on a canvas that draws nothing. chartSetup.ts is bundled with `@` aliased to
 * `src` and its stylesheet left empty.
 */
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, mock, test } from 'node:test';
import { pathToFileURL } from 'node:url';

import type * as ChartJS from 'chart.js';
import { build } from 'esbuild';

import { readSketch } from '../../../components/organisms/Studio/canvas/sketch.ts';
import type * as ChartSetup from '../../../components/organisms/Studio/canvas/chart/chartSetup.ts';
import type { ValueAxis } from '../../chat/widgets.ts';
import { DEFAULT_THEME, deriveTheme } from '../theme.ts';

const REPO = join(import.meta.dirname, '../../../..');

let out: string;
let chartjs: typeof ChartJS;
let buildChartOptions: typeof ChartSetup.buildChartOptions;
let frames: (() => void)[] = [];

before(async () => {
    out = await mkdtemp(join(tmpdir(), 'chart-layout-'));

    const file = join(out, 'chartSetup.mjs');

    await build({
        stdin: {
            contents: [
                "export * as chartjs from 'chart.js';",
                "export { buildChartOptions } from '@/components/organisms/Studio/canvas/chart/chartSetup';",
            ].join('\n'),
            resolveDir: REPO,
            loader: 'ts',
        },
        absWorkingDir: REPO,
        bundle: true,
        platform: 'node',
        format: 'esm',
        outfile: file,
        alias: { '@': './src' },
        loader: { '.scss': 'empty' },
        logLevel: 'error',
    });

    // Chart.js takes the window's animation frames when it is imported.
    Object.assign(globalThis, {
        window: {
            requestAnimationFrame: (frame: () => void) => frames.push(frame),
            matchMedia: () => ({ matches: false }),
        },
    });
    mock.timers.enable({ apis: ['Date'] });

    ({ chartjs, buildChartOptions } = await import(pathToFileURL(file).href));
});

after(async () => {
    await rm(out, { recursive: true, force: true });
});

// Runs the frames due `ms` later, by default after every running animation's
// duration.
const runFrame = (ms = 2000) => {
    mock.timers.tick(ms);

    const due = frames;

    frames = [];
    due.forEach((frame) => frame());
};

const box = (left: number, top: number, width: number, height: number) => ({
    left,
    top,
    width,
    height,
    right: left + width,
    bottom: top + height,
});

const context = (height: number) => {
    const canvas = {
        width: 400,
        height,
        getBoundingClientRect: () => box(0, 0, canvas.width, canvas.height),
    };
    const ctx: object = new Proxy(
        {},
        {
            get: (_, key) =>
                key === 'canvas'
                    ? canvas
                    : key === 'measureText'
                      ? (text: string) => ({ width: text.length * 5 })
                      : () => {},
            set: () => true,
        },
    );

    return Object.assign(canvas, { getContext: () => ctx }) as unknown as HTMLCanvasElement;
};

// A one-bar ranking in a plot of `height` px, and the band it last reported.
const ranking = (height: number) => {
    let band = 0;
    const chart = new chartjs.Chart(context(height), {
        type: 'bar',
        // The platform for a page without a DOM, which turns animations off
        // unless told otherwise.
        platform: class extends chartjs.BasicPlatform {
            override updateConfig() {}
        },
        data: { labels: ['Kenya'], datasets: [{ data: [24] }] },
        options: buildChartOptions(1, true, deriveTheme(DEFAULT_THEME), {
            horizontal: true,
            unit: 'USD',
            rows: true,
            onLayout: (layout) => {
                band = layout.band;
            },
        }) as ChartJS.ChartOptions<'bar'>,
    });

    return { chart, band };
};

test('a resize held on the last frame of an animation does not undo a later one', () => {
    const { chart } = ranking(140);

    // The first frame draws the end of the animation, and the second ends it.
    runFrame();
    chart.resize(400, 141);
    runFrame();
    chart.resize(400, 96);

    while (frames.length > 0) {
        runFrame();
    }

    assert.equal(chart.height, 96);
});

test('a ranking reports the same band in a short plot as in a tall one', () => {
    const { band } = ranking(600);

    assert.ok(band > 0);
    assert.equal(ranking(60).band, band);
});

for (const kind of ['line', 'ranking'] as const) {
    test(`a ${kind} starts from its sketch once, and later updates are Chart.js's own`, (t) => {
        // An outline with a line and one bar, over the whole plot.
        const sketched = { getBoundingClientRect: () => box(40, 60, 200, 60) };

        Object.assign(globalThis, {
            document: {
                querySelectorAll: () => [
                    {
                        getBoundingClientRect: () => box(0, 0, 400, 200),
                        querySelector: () => sketched,
                        querySelectorAll: () => [sketched],
                    },
                ],
            },
        });
        t.after(() => Reflect.deleteProperty(globalThis, 'document'));

        const line = kind === 'line';
        const draw = (landsOn?: 'line' | 'ranking') => {
            const canvas = context(200);
            const chart = new chartjs.Chart<'line' | 'bar'>(canvas, {
                type: line ? 'line' : 'bar',
                platform: class extends chartjs.BasicPlatform {
                    override updateConfig() {}
                },
                data: { labels: ['2021', '2022', '2023'], datasets: [{ data: [24, 12, 36] }] },
                options: buildChartOptions(1, true, deriveTheme(DEFAULT_THEME), {
                    horizontal: !line,
                    landsOn,
                }) as ChartJS.ChartOptions<'line' | 'bar'>,
            });
            const at = () => chart.getDatasetMeta(0).data.map((each) => each[line ? 'y' : 'x']);
            const end = () =>
                chart
                    .getDatasetMeta(0)
                    .data.map((each) => each.getProps(['x', 'y'], true)[line ? 'y' : 'x']);
            // The time each point's animation takes, in a kind of update.
            const lasts = () =>
                ['default', 'active', 'resize', 'show', 'hide'].map(
                    (mode) =>
                        (
                            chart.getDatasetMeta(0).controller as unknown as {
                                _resolveAnimations: (
                                    index: number,
                                    mode: string,
                                ) => { _properties: Map<string, { duration?: number }> };
                            }
                        )
                            ._resolveAnimations(0, mode)
                            ._properties.get(line ? 'y' : 'x')?.duration,
                );

            return { canvas, chart, at, end, lasts };
        };
        const { canvas, chart, at, end, lasts } = draw(kind);
        const edge = readSketch(canvas, kind)!;
        const { x, y } = chart.scales as { x: ChartJS.Scale; y: ChartJS.Scale };

        // The animation starts at the frame after the draw.
        runFrame(0);
        assert.deepEqual(
            at().map(Math.round),
            [0, 1, 2].map((i) => Math.round(edge((line ? x : y).getPixelForValue(i)))),
        );
        runFrame(280);
        assert.notDeepEqual(at(), end());
        runFrame(280);
        assert.deepEqual(at(), end());
        runFrame();

        // A resize puts the points in place at once.
        chart.resize(300, 100);
        assert.deepEqual(at(), end());

        // New data, a hover and a hidden series take the time they take on a
        // chart that landed on nothing.
        chart.data.datasets[0]!.data = [36, 12, 24];
        chart.update();
        runFrame(0);
        runFrame(600);
        assert.notDeepEqual(at(), end());
        runFrame(400);
        assert.deepEqual(at(), end());
        assert.deepEqual(lasts(), draw().lasts());
    });
}

// A line through `values`, one a year, on the value axis `ordinal` picks.
const line = (
    values: number[],
    options: { ordinal?: boolean; spark?: boolean; valueAxis?: ValueAxis },
) =>
    new chartjs.Chart(context(240), {
        type: 'line',
        platform: class extends chartjs.BasicPlatform {
            override updateConfig() {}
        },
        data: {
            labels: values.map((_, index) => String(2000 + index)),
            datasets: [{ data: values }],
        },
        options: buildChartOptions(1, false, deriveTheme(DEFAULT_THEME), {
            unit: 'USD',
            ...options,
        }) as ChartJS.ChartOptions<'line'>,
    });

test('a line of ranks has whole ticks from 1 at its top, and a line of amounts rises from 0', () => {
    for (const ranks of [
        [7, 3, 1],
        [1, 1],
        [48, 12, 5],
        [2, 3],
    ]) {
        const { y } = line(ranks, { ordinal: true }).scales;
        const ticks = y!.ticks.map(({ value }) => value);

        assert.equal(ticks[0] === 1 || ticks.at(-1) === 1, true, String(ticks));
        assert.ok(ticks.every(Number.isInteger), String(ticks));
        assert.equal(y!.min, 1);
        assert.equal(y!.getPixelForValue(1), y!.top);
        assert.ok(y!.getPixelForValue(1) < y!.getPixelForValue(2));
    }

    const { y } = line([7, 3, 1], {}).scales;

    assert.equal(y!.min, 0);
    assert.equal(y!.getPixelForValue(0), y!.bottom);
});

test('a line keeps the bounds its author fixed, and a log axis runs between powers of ten', () => {
    const axis = (values: number[], valueAxis: ValueAxis, spark = false) => {
        const { y } = line(values, { valueAxis, spark }).scales;

        return { y: y!, ticks: y!.ticks.map(({ value }) => Number(value.toPrecision(3))) };
    };
    const fixed = axis([60, 80], { min: 50, max: 100 });

    assert.deepEqual([fixed.y.min, fixed.y.max], [50, 100]);
    assert.equal(axis([60, 80], { min: 50 }).y.min, 50);
    assert.equal(axis([60, 80], { max: 100 }).y.min, 0);

    for (const [values, stated, low, high, ticks] of [
        [[3, 40_000], {}, 1, 100_000, [1, 10, 100, 1000, 10_000, 100_000]],
        [[0.002, 900_000], {}, 0.001, 1_000_000, [0.001, 0.1, 10, 1000, 100_000]],
        [[20, 60], {}, 10, 100, [10, 17.8, 31.6, 56.2, 100]],
        [[10, 10], {}, 1, 100, [1, 10, 100]],
        [[20, 4000], { min: 5, max: 5000 }, 5, 5000, [10, 100, 1000]],
    ] as [number[], ValueAxis, number, number, number[]][]) {
        for (const spark of [false, true]) {
            const drawn = axis(values, { log: true, ...stated }, spark);

            assert.ok(Math.abs(drawn.y.min / low - 1) < 1e-9, String(values));
            assert.ok(Math.abs(drawn.y.max / high - 1) < 1e-9, String(values));
            if (!spark) assert.deepEqual(drawn.ticks, ticks);
        }
    }

    assert.deepEqual(
        axis([0.002, 0.007], { log: true }).y.ticks.map(({ label }) => label),
        ['0.001', '0.00178', '0.0032', '0.0056', '0.01'],
    );
    assert.deepEqual(
        axis([1002, 1008], { log: true, min: 1000, max: 1010 }).y.ticks.map(({ label }) => label),
        ['1.0000K', '1.0025K', '1.0050K', '1.0075K', '1.0100K'],
    );
    assert.deepEqual(
        axis([1002, 1008], { min: 1000, max: 1010 }).y.ticks.map(({ label }) => label),
        ['1.000K', '1.005K', '1.010K'],
    );

    const long = axis([3, 40_000], { log: true }).y as unknown as {
        ticks: unknown[];
        _computeGridLineItems: (area: unknown) => unknown[];
        chart: { chartArea: unknown };
    };

    assert.equal(long._computeGridLineItems(long.chart.chartArea).length, long.ticks.length);

    const { y } = axis([1, 10, 100], { log: true });

    assert.match(String((y.options as { title?: { text: string } }).title?.text), /log scale$/);

    assert.ok(Math.abs(y.getPixelForValue(10) - (y.top + y.bottom) / 2) < 1e-6);
});

test('a sparkline of ranks has the first rank at its top', () => {
    const above = (ordinal: boolean): boolean => {
        const { y } = line([7, 3, 1], { ordinal, spark: true }).scales;

        return y!.getPixelForValue(1) < y!.getPixelForValue(7);
    };

    assert.deepEqual([above(true), above(false)], [true, false]);
});
