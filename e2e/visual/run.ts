/**
 * Screenshots the same routes on two running servers and reports the pixels that differ.
 *
 *   pnpm test:visual --base http://localhost:3201 --head http://localhost:3202
 *
 * Options: `--out <dir>` (default `visual-report`), `--max-pixels <n>` (default 0, the most
 * pixels a capture may differ in outside its masks and noise). Exits 1 when a capture differs,
 * changes size, answers an unexpected status, raises a page error or fails to load, and 2 on
 * bad arguments.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';

import { type Browser, chromium, type Page } from 'playwright-core';

import {
    compareImages,
    DEFAULT_MAX_PIXELS,
    exceedsMaxPixels,
    measureNoise,
    parseMaxPixels,
} from './diff.ts';
import { NAVIGATION, ROUTES, VIEWPORTS, type Viewport } from './routes.ts';

type Capture = {
    name: string;
    viewport: Viewport;
    // The main document's status on both servers.
    status: number;
    css?: string;
    mask?: string[];
    // Loads the page and returns the status of the main document.
    open: (page: Page, origin: string) => Promise<number>;
};

async function goto(page: Page, url: string): Promise<number> {
    const response = await page.goto(url, { waitUntil: 'networkidle' });
    if (!response) throw new Error(`${url} gave no response`);
    return response.status();
}

const captures: Capture[] = VIEWPORTS.flatMap((viewport) => [
    ...ROUTES.map(({ name, path, status, css, mask }) => ({
        name,
        viewport,
        status,
        css,
        mask,
        open: (page: Page, origin: string) => goto(page, new URL(path, origin).href),
    })),
    {
        name: NAVIGATION.name,
        viewport,
        status: 200,
        mask: NAVIGATION.mask,
        open: async (page: Page, origin: string) => {
            const status = await goto(page, new URL(NAVIGATION.start, origin).href);
            await page.evaluate('window.__reseed()');
            // A hard navigation loads a new document and drops the marker.
            await page.evaluate('window.__clientNavigation = true');
            await Promise.all([
                page.waitForURL((url) => url.pathname === NAVIGATION.end),
                page.locator(NAVIGATION.linkSelector).first().click(),
            ]);
            await page.waitForLoadState('networkidle');
            if ((await page.evaluate('window.__clientNavigation')) !== true) {
                throw new Error(`${NAVIGATION.start} to ${NAVIGATION.end} was a hard navigation`);
            }
            return status;
        },
    },
]);

// Each capture shoots the base twice and the head once. Pixels that differ between the two
// base shots (hero scenes redraw on timers) are left out of the head comparison, so noise
// never counts and a real change that touches only those pixels is the one thing missed.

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

type Shot = { png: Buffer; status: number };

async function shoot(browser: Browser, capture: Capture, origin: string): Promise<Shot> {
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
        const pageErrors: string[] = [];
        page.on('pageerror', (error) => pageErrors.push(error.message));
        const status = await capture.open(page, origin);
        if (status !== capture.status) {
            throw new Error(`${origin} answered ${status}, expected ${capture.status}`);
        }
        await page.evaluate(() => document.fonts.ready);
        await page.waitForLoadState('networkidle');
        await scrollThrough(page, capture.viewport.height);
        if (capture.css) await page.addStyleTag({ content: capture.css });
        const masks = (capture.mask ?? []).map((selector) => ({
            selector,
            locator: page.locator(selector),
        }));
        for (const { selector, locator } of masks) {
            if ((await locator.count()) === 0) {
                throw new Error(`${origin} has no element for the mask ${selector}`);
            }
        }
        await page.waitForTimeout(SETTLE_MS);
        const png = await page.screenshot({
            fullPage: true,
            animations: 'disabled',
            mask: masks.map(({ locator }) => locator),
        });
        if (pageErrors.length > 0) {
            throw new Error(`${origin} raised page errors: ${pageErrors.join('; ')}`);
        }
        return { png, status };
    } finally {
        await context.close();
    }
}

const { values } = parseArgs({
    options: {
        base: { type: 'string' },
        head: { type: 'string' },
        out: { type: 'string', default: 'visual-report' },
        'max-pixels': { type: 'string', default: String(DEFAULT_MAX_PIXELS) },
    },
});
if (!values.base || !values.head) {
    console.error(
        'usage: pnpm test:visual --base <url> --head <url> [--out <dir>] [--max-pixels <n>]',
    );
    process.exit(2);
}
if (new URL(values.base).origin === new URL(values.head).origin) {
    console.error(
        '--base and --head are the same origin, so the run would compare a server with itself',
    );
    process.exit(2);
}
const maxPixels = parseMaxPixels(values['max-pixels'] ?? String(DEFAULT_MAX_PIXELS));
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
    noise: number;
    sizeChanged: boolean;
    result: 'pass' | 'fail';
    error?: string;
};
const rows: Row[] = [];

try {
    for (const capture of captures) {
        const label = `${capture.name}-${capture.viewport.name}`;
        const row = { name: capture.name, viewport: capture.viewport.name };
        try {
            // One after another, so the shots never compete for the machine.
            const baseShot = await shoot(browser, capture, values.base);
            const baseAgain = await shoot(browser, capture, values.base);
            const headShot = await shoot(browser, capture, values.head);
            const noise = measureNoise(baseShot.png, baseAgain.png);
            const result = compareImages(baseShot.png, headShot.png, noise);
            await Promise.all([
                writeFile(join(out, `${label}.base.png`), baseShot.png),
                writeFile(join(out, `${label}.head.png`), headShot.png),
                writeFile(join(out, `${label}.diff.png`), result.diff),
            ]);
            const failed =
                exceedsMaxPixels(result.differing, maxPixels) ||
                result.sizeChanged ||
                noise.sizeChanged;
            rows.push({
                ...row,
                differing: result.differing,
                noise: noise.count,
                sizeChanged: result.sizeChanged,
                result: failed ? 'fail' : 'pass',
            });
            console.log(
                `${failed ? 'FAIL' : 'ok  '} ${label}: ${result.differing} px differ, ${noise.count} px noise` +
                    (result.sizeChanged ? ' (page size changed)' : '') +
                    (noise.sizeChanged ? ' (base size changed between shots)' : ''),
            );
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            rows.push({
                ...row,
                differing: 0,
                noise: 0,
                sizeChanged: false,
                result: 'fail',
                error: message,
            });
            console.log(`FAIL ${label}: ${message}`);
        }
    }
} finally {
    await browser.close();
}

const failures = rows.filter((row) => row.result === 'fail');
await writeFile(
    join(out, 'summary.json'),
    JSON.stringify(
        { base: values.base, head: values.head, maxPixels, rows, failures: failures.length },
        null,
        2,
    ) + '\n',
);
console.log(
    `${rows.length - failures.length}/${rows.length} captures passed (at most ${maxPixels} differing pixels); report in ${out}`,
);
process.exit(failures.length > 0 ? 1 : 0);
