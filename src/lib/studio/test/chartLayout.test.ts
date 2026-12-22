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

import type * as ChartSetup from '../../../components/organisms/Studio/canvas/chart/chartSetup.ts';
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

// A frame that comes after every running animation's duration.
const runFrame = () => {
    mock.timers.tick(2000);

    const due = frames;

    frames = [];
    due.forEach((frame) => frame());
};

const context = (height: number) => {
    const canvas = { width: 400, height };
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
