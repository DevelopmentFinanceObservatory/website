/** Plays a recorded scenario in /studio as a reader would, behind routes that answer for it. */
import type { Browser, Page } from 'playwright-core';

import '../../src/lib/test/serverModules.ts';

import { type Act, type Frame, type Scenario } from './scenario.ts';
import { Player, serveHarness } from './harness.ts';
import { CALLER_KEY } from './site.ts';

const { GUEST_COOKIE, issueGuestCookie } = await import('../../src/lib/tokens/guest.ts');

export type Layout = 'classic' | 'prompt';

export type Session = {
    browser: Browser;
    siteUrl: string;
    page: Page;
    player: Player;
    errors: string[];
    unanswered: string[];
    close: () => Promise<void>;
};

// The page walls a guest's prompt field after five prompts, so the count reads as 0.
const GUEST_COUNT_KEY = 'dfo-guest-prompts';
const GUEST_PROMPTS = 5;

const CONSENT_LOADER = /^https:\/\/web\.cmp\.usercentrics\.eu\/ui\/loader\.js/;

// Reads that no recording has, answered as each route answers them.
const neighbour = (method: string, pathname: string): { status: number; body: unknown } | null => {
    const missing = (detail: string) => ({
        status: 404,
        body: {
            type: '/codes/not_found',
            title: 'Not Found',
            status: 404,
            detail,
            code: 'not_found',
            retryable: false,
        },
    });

    if (/^\/api\/source-doc\//.test(pathname)) {
        return missing('No documentation is recorded.');
    }

    if (pathname.startsWith('/api/version-download/') || pathname.startsWith('/api/share')) {
        return missing('No files or shares are recorded.');
    }

    if (pathname === '/api/download-pin') {
        return { status: 204, body: null };
    }

    if (pathname === '/api/feedback' && method === 'POST') {
        return { status: 200, body: { ok: true, message: 'Thanks for your feedback!' } };
    }

    return null;
};

export const openStudio = async (
    browser: Browser,
    siteUrl: string,
    scenario: Scenario,
    layout: Layout,
    {
        cookie,
        viewport = { width: 1440, height: 900 },
        reducedMotion = 'no-preference',
    }: {
        cookie?: { name: string; value: string };
        viewport?: { width: number; height: number };
        reducedMotion?: 'reduce' | 'no-preference';
    } = {},
): Promise<Session> => {
    const player = new Player(scenario, { holdsRemovals: layout === 'prompt' });
    const harness = await serveHarness(player);
    const context = await browser.newContext({
        viewport,
        reducedMotion,
        colorScheme: 'light',
    });
    const page = await context.newPage();

    if (cookie) {
        await context.addCookies([{ ...cookie, url: siteUrl }]);

        // A cookie the site does not take would play the scenario as a guest's.
        const session = await context.request.get(`${siteUrl}/api/auth/get-session`);
        const body = (await session.json().catch(() => null)) as { user?: unknown } | null;

        if (!body?.user) {
            await context.close();
            await harness.close();
            throw new Error(`setup: the site does not sign the reader in (${session.status()})`);
        }
    } else {
        await context.addCookies([
            { name: GUEST_COOKIE, value: issueGuestCookie(CALLER_KEY), url: siteUrl },
        ]);
    }

    page.setDefaultTimeout(10_000);
    const errors: string[] = [];
    const unanswered: string[] = [];
    const site = new URL(siteUrl);

    if (scenario.turns.length > GUEST_PROMPTS) {
        await context.addInitScript((key) => {
            const read = Storage.prototype.getItem;

            Storage.prototype.getItem = function getItem(name: string) {
                return name === key ? '0' : read.call(this, name);
            };
        }, GUEST_COUNT_KEY);
    }

    page.on('console', (message) => {
        if (message.type() === 'error') {
            errors.push(`console: ${message.text()}`);
        }
    });
    page.on('pageerror', (error) => errors.push(`page error: ${error.message}`));

    await page.route('**/*', async (route) => {
        const request = route.request();
        const url = new URL(request.url());

        if (url.origin !== site.origin) {
            if (CONSENT_LOADER.test(url.href)) {
                return route.fulfill({ status: 200, contentType: 'text/javascript', body: '' });
            }

            unanswered.push(`${request.method()} ${url.href}`);

            return route.abort('blockedbyclient');
        }

        const { pathname, search } = url;

        if (pathname.startsWith('/api/studio/')) {
            return route.continue({ url: `${harness.url}${pathname}${search}` });
        }

        // A reopened conversation asks whether its cards' data was withdrawn.
        if (/^\/v2\/datasets\/[^/]+\/versions\/[^/]+$/.test(pathname)) {
            return route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
        }

        if (pathname === '/api/events') {
            return route.fulfill({ status: 204, body: '' });
        }

        // The site answers a signed-in reader's account reads from the throwaway database.
        if (
            cookie &&
            (pathname.startsWith('/api/auth/') ||
                pathname.startsWith('/api/conversations') ||
                pathname === '/api/account/admin')
        ) {
            return route.continue();
        }

        if (pathname === '/api/auth/get-session') {
            return route.fulfill({ status: 200, contentType: 'application/json', body: 'null' });
        }

        const answer = neighbour(request.method(), pathname);

        if (answer) {
            return route.fulfill({
                status: answer.status,
                contentType: 'application/json',
                body: answer.body === null ? '' : JSON.stringify(answer.body),
            });
        }

        if (pathname.startsWith('/api/')) {
            unanswered.push(`${request.method()} ${pathname}${search}`);

            return route.fulfill({
                status: 501,
                contentType: 'application/json',
                body: '{"error":"not_implemented"}',
            });
        }

        return route.continue();
    });

    await page.goto(`${siteUrl}/studio?studio=${layout}`, { waitUntil: 'load' });

    return {
        browser,
        siteUrl,
        page,
        player,
        errors,
        unanswered,
        close: async () => {
            await context.close();
            await harness.close();
        },
    };
};

export const segmentEnd = (player: Player, turn: number, segment: number) =>
    new Promise<void>((resolve) => {
        const check = (ended: { turn: number; segment: number }) => {
            if (ended.turn === turn && ended.segment === segment) {
                player.off('segment-end', check);
                resolve();
            }
        };

        player.on('segment-end', check);
    });

// Endless animations and those a scroll position drives never finish, so they are skipped.
export const settle = async (page: Page) => {
    await page.waitForTimeout(300);
    await page
        .waitForFunction(
            () =>
                document
                    .getAnimations()
                    .every(
                        (one) =>
                            one.playState !== 'running' ||
                            !(one.timeline instanceof DocumentTimeline) ||
                            one.effect?.getComputedTiming().iterations === Infinity,
                    ),
            null,
            { timeout: 5000, polling: 100 },
        )
        .catch(() => {});
};

export const ask = async (page: Page, question: string) => {
    const named = page
        .getByRole('textbox', { name: /ask|question|follow|message/i })
        .filter({ visible: true });
    const field =
        (await named.count()) > 0
            ? named.first()
            : page.getByRole('textbox').filter({ visible: true }).first();

    await field.fill(question);
    await field.press('Enter');
};

// One single-choice question sends on the pick (ClarifyPicker). Other forms have a button.
export const answer = async (page: Page, act: Act, pause?: Frame) => {
    if (act.kind === 'approve') {
        await page
            .getByRole('button', { name: /^approve/i })
            .filter({ visible: true })
            .first()
            .click();

        return;
    }

    for (const label of Object.values(act.picks)) {
        await page
            .getByRole('radio', { name: label })
            .or(page.getByRole('button', { name: label, exact: true }))
            .or(page.getByRole('checkbox', { name: label }))
            .filter({ visible: true })
            .first()
            .click();
    }

    const questions = (pause?.questions ?? []) as { input?: string }[];
    const sendsOnPick = questions.length === 1 && questions[0]!.input === 'single_select';

    if (!sendsOnPick) {
        await page
            .getByRole('button', { name: /^(submit|continue|answer|done|next)\b/i })
            .filter({ visible: true })
            .first()
            .click();
    }
};

/** Turns count from 1. `atPause` runs before the reader answers the pause. */
export const playTurn = async (
    session: Session,
    at: number,
    {
        atPause = async () => {},
        segmentMs = 30_000,
        until,
    }: {
        atPause?: (turn: number, segment: number) => Promise<void>;
        segmentMs?: number;
        until?: number;
    } = {},
) => {
    const { page, player } = session;
    const turn = player.scenario.turns[at - 1]!;

    for (const [index, segment] of turn.segments.entries()) {
        if (until !== undefined && index > until) {
            return;
        }

        const ended = segmentEnd(player, at, index);

        if (index === 0) {
            await ask(page, turn.question);
        } else {
            await atPause(at, index - 1);
            await answer(page, segment.act!, turn.segments[index - 1]!.frames.at(-1));
        }

        let timer: ReturnType<typeof setTimeout> | undefined;

        try {
            await Promise.race([
                ended,
                new Promise((_, reject) => {
                    timer = setTimeout(
                        () =>
                            reject(
                                new Error(
                                    `turn ${at} segment ${index}: no stream ended in ${segmentMs / 1000} s`,
                                ),
                            ),
                        segmentMs,
                    );
                }),
            ]);
        } finally {
            clearTimeout(timer);
        }

        await settle(page);
    }
};

export const play = async (
    session: Session,
    atPause: (turn: number, segment: number) => Promise<void>,
    { segmentMs = 30_000 } = {},
) => {
    for (const at of session.player.scenario.turns.keys()) {
        await playTurn(session, at + 1, { atPause, segmentMs });
    }
};
