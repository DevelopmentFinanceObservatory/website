/**
 * Screenshots the same routes on two running servers and reports the pixels that differ.
 *
 *   pnpm test:visual --base http://localhost:3201 --head http://localhost:3202
 *
 * Options: `--out <dir>` (default `visual-report`), `--threshold <fraction>` (default 0.001,
 * which is 0.1% of a capture's pixels). Exits 1 when any capture exceeds the threshold.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';

import { type Browser, chromium, type Page } from 'playwright-core';

import {
    type Comparison,
    compareImages,
    DEFAULT_THRESHOLD,
    exceedsThreshold,
    parseThreshold,
} from './diff.ts';
import { NAVIGATION, ROUTES, VIEWPORTS, type Viewport } from './routes.ts';

type Capture = {
    name: string;
    viewport: Viewport;
    css?: string;
    mask?: string[];
    open: (page: Page, origin: string) => Promise<void>;
};

const captures: Capture[] = VIEWPORTS.flatMap((viewport) => [
    ...ROUTES.map(({ name, path, css, mask }) => ({
        name,
        viewport,
        css,
        mask,
        open: async (page: Page, origin: string) => {
            await page.goto(new URL(path, origin).href, { waitUntil: 'networkidle' });
        },
    })),
    {
        name: NAVIGATION.name,
        viewport,
        open: async (page: Page, origin: string) => {
            await page.goto(new URL(NAVIGATION.start, origin).href, { waitUntil: 'networkidle' });
            await page.evaluate('window.__reseed()');
            await Promise.all([
                page.waitForURL((url) => url.pathname === NAVIGATION.end),
                page.locator(NAVIGATION.linkSelector).first().click(),
            ]);
            await page.waitForLoadState('networkidle');
        },
    },
]);

// Hero scenes on the home page redraw on timers, so two loads of one build can differ. A
// capture is retaken up to this many times and the closest pair is kept; a real change
// shows in every pair.
const ATTEMPTS = 3;

// Entrance animations and canvas scenes that start after the network goes idle.
const SETTLE_MS = 1500;

const SEED_RANDOM = `(() => {
    let state = 0x9e3779b9;
    window.__reseed = () => { state = 0x9e3779b9; };
    Math.random = () => {
        state = (state + 0x6d2b79f5) | 0;
        let t = Math.imul(state ^ (state >>> 15), 1 | state);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
})();`;

// Scroll-driven sections (reveals, cards that move with the scroll) end in the same state
// only when every capture scrolls the page the same way before the shot.
async function scrollThrough(page: Page, step: number): Promise<void> {
    const height = await page.evaluate(() => document.documentElement.scrollHeight);
    for (let y = 0; y < height; y += step) {
        await page.evaluate((top) => window.scrollTo(0, top), y);
        await page.waitForTimeout(100);
    }
    await page.evaluate(() => window.scrollTo(0, 0));
}

async function shoot(browser: Browser, capture: Capture, origin: string): Promise<Buffer> {
    const context = await browser.newContext({
        viewport: { width: capture.viewport.width, height: capture.viewport.height },
        reducedMotion: 'reduce',
        deviceScaleFactor: 1,
    });
    try {
        // The site picks Studio's example questions and decorative scatter at random, so
        // each page load starts from the same seed.
        await context.addInitScript(SEED_RANDOM);
        const page = await context.newPage();
        await capture.open(page, origin);
        await page.evaluate(() => document.fonts.ready);
        await page.waitForLoadState('networkidle');
        await scrollThrough(page, capture.viewport.height);
        if (capture.css) await page.addStyleTag({ content: capture.css });
        await page.waitForTimeout(SETTLE_MS);
        return await page.screenshot({
            fullPage: true,
            animations: 'disabled',
            mask: capture.mask?.map((selector: string) => page.locator(selector)),
        });
    } finally {
        await context.close();
    }
}

const { values } = parseArgs({
    options: {
        base: { type: 'string' },
        head: { type: 'string' },
        out: { type: 'string', default: 'visual-report' },
        threshold: { type: 'string', default: String(DEFAULT_THRESHOLD) },
    },
});
if (!values.base || !values.head) {
    console.error(
        'usage: pnpm test:visual --base <url> --head <url> [--out <dir>] [--threshold <fraction>]',
    );
    process.exit(2);
}
const threshold = parseThreshold(values.threshold ?? String(DEFAULT_THRESHOLD));
const out = values.out ?? 'visual-report';
await mkdir(out, { recursive: true });

const browser = await chromium.launch({
    headless: true,
    ignoreDefaultArgs: ['--hide-scrollbars'],
    args: ['--disable-features=OverlayScrollbar'],
});

type Row = {
    name: string;
    viewport: string;
    differing: number;
    ratio: number;
    sizeChanged: boolean;
    failed: boolean;
    error?: string;
};
const rows: Row[] = [];

try {
    for (const capture of captures) {
        const label = `${capture.name}-${capture.viewport.name}`;
        const row = { name: capture.name, viewport: capture.viewport.name };
        try {
            let best: { basePng: Buffer; headPng: Buffer; result: Comparison } | undefined;
            for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
                const [basePng, headPng] = await Promise.all([
                    shoot(browser, capture, values.base),
                    shoot(browser, capture, values.head),
                ]);
                const result = compareImages(basePng, headPng);
                if (!best || result.ratio < best.result.ratio) best = { basePng, headPng, result };
                if (!exceedsThreshold(best.result.ratio, threshold)) break;
            }
            if (!best) throw new Error('no capture was taken');
            const { basePng, headPng, result } = best;
            await Promise.all([
                writeFile(join(out, `${label}.base.png`), basePng),
                writeFile(join(out, `${label}.head.png`), headPng),
                writeFile(join(out, `${label}.diff.png`), result.diff),
            ]);
            const failed = exceedsThreshold(result.ratio, threshold);
            rows.push({
                ...row,
                differing: result.differing,
                ratio: result.ratio,
                sizeChanged: result.sizeChanged,
                failed,
            });
            console.log(
                `${failed ? 'FAIL' : 'ok  '} ${label}: ${(result.ratio * 100).toFixed(3)}% differ` +
                    (result.sizeChanged ? ' (page size changed)' : ''),
            );
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            rows.push({
                ...row,
                differing: 0,
                ratio: 0,
                sizeChanged: false,
                failed: true,
                error: message,
            });
            console.log(`FAIL ${label}: ${message}`);
        }
    }
} finally {
    await browser.close();
}

const failures = rows.filter((row) => row.failed);
await writeFile(
    join(out, 'summary.json'),
    JSON.stringify(
        { base: values.base, head: values.head, threshold, rows, failures: failures.length },
        null,
        2,
    ) + '\n',
);
console.log(
    `${rows.length - failures.length}/${rows.length} captures within ${threshold * 100}%; report in ${out}`,
);
process.exit(failures.length > 0 ? 1 : 0);
