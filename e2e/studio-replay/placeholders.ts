/**
 * Placeholders for coming cards, played from recorded streams with the
 * contract's placeholder members added (coming.ts). The Prompt layout draws
 * each placeholder (`data-coming`) from its drawing line's running frame
 * until its card lands in its place, the line closes or the stream ends.
 * The outlines of expected cards stand in the last row, named by kind, until
 * the announced cards take their places. In the first turn they come with the
 * question's opening line, and go when the first of its tools ends with no
 * `search` or `fetch` started. In a later turn they come with its first
 * `search` or `fetch`, which alone move the view to them. The classic layout
 * draws neither and behaves as it does without the members.
 */
import assert from 'node:assert/strict';

import type { Page } from 'playwright-core';

import { type Expected, withComing, withExpected } from './coming.ts';
import { openStudio, playTurn, type Session, settle } from './page.ts';
import {
    clean,
    created,
    onCanvas,
    type Regression,
    shownCards,
    visible,
    within,
} from './regressions.ts';
import {
    type Frame,
    loadScenario,
    type Manifest,
    manifestAfter,
    type Scenario,
} from './scenario.ts';

const SHOW_MS = 10_000;

// Waits until nothing on the board moves. No transition or animation of a
// finite length runs on it or inside it (getAnimations()). Cards and
// placeholders are placed by `translate` on a transition, so a place read
// before then is a place on the way.
const still = (page: Page) =>
    page.waitForFunction(
        () => {
            const board = document.querySelector('[data-board-foot]')?.parentElement;

            return (
                !!board &&
                board
                    .getAnimations({ subtree: true })
                    .every(
                        (one) =>
                            one.playState !== 'running' ||
                            one.effect?.getComputedTiming().iterations === Infinity,
                    )
            );
        },
        null,
        { timeout: 5000, polling: 50 },
    );

// The placeholders on the page: id, label and place on the board. A slot's
// offsetLeft and offsetTop are 0 on this board, so the place is its bounding
// rectangle less the board's.
const ghosts = (page: Page) =>
    page.evaluate(() =>
        [...document.querySelectorAll<HTMLElement>('[data-coming]')].map((ghost) => {
            const box = ghost.getBoundingClientRect();
            const board = ghost.parentElement!.getBoundingClientRect();

            return {
                id: ghost.dataset.coming!,
                label:
                    ghost.querySelector('[class*="comingKind"]:not([data-off])')?.textContent ?? '',
                left: Math.round(box.left - board.left),
                top: Math.round(box.top - board.top),
                width: Math.round(box.width),
                height: Math.round(box.height),
            };
        }),
    );

// The properties the endless animations of the placeholders change.
const waitsBy = (page: Page) =>
    page.evaluate(() => {
        const kept = new Set(['offset', 'computedOffset', 'easing', 'composite']);
        const changed = [...document.querySelectorAll('[data-coming]')]
            .flatMap((ghost) => ghost.getAnimations({ subtree: true }))
            .map((one) => one.effect as KeyframeEffect)
            .filter((effect) => effect.getComputedTiming().iterations === Infinity)
            .flatMap((effect) => effect.getKeyframes().flatMap(Object.keys))
            .filter((name) => !kept.has(name));

        return [...new Set(changed)];
    });

// Keeps the element that draws each placeholder, to be asked for later.
const keepGhosts = (page: Page) =>
    page.evaluate(() => {
        Object.assign(window, {
            replayKept: [...document.querySelectorAll('[data-coming]')],
        });
    });

// The places among the placeholders of the elements kept, in order.
const keptGhosts = (page: Page) =>
    page.evaluate(() => {
        const drawn = [...document.querySelectorAll('[data-coming]')];

        return (window as unknown as { replayKept: Element[] }).replayKept.map((one) =>
            drawn.indexOf(one),
        );
    });

// Where card `id` stands on the board, measured as `ghosts` measures.
const placeOf = (page: Page, id: string) =>
    page.evaluate((card) => {
        const element = document.querySelector<HTMLElement>(`[data-card-id="${card}"]`);

        if (!element?.parentElement) return null;

        const box = element.getBoundingClientRect();
        const board = element.parentElement.getBoundingClientRect();

        return {
            left: Math.round(box.left - board.left),
            top: Math.round(box.top - board.top),
            width: Math.round(box.width),
            height: Math.round(box.height),
        };
    }, id);

// Whether key number `id`'s caption or source takes more than one line, or its
// source leaves the Built with mark no room beside it.
const footWraps = (page: Page, id: string) =>
    page.evaluate((card) => {
        const lines = (element: Element) => {
            const range = document.createRange();

            range.selectNodeContents(element);

            return new Set([...range.getClientRects()].map((box) => Math.round(box.bottom))).size;
        };

        const find = (name: string) =>
            document.querySelector(`[data-card-id="${card}"] [class*="${name}"]`);
        const source = find('creditName');
        const mark = find('builtWith');
        const drops =
            !!source &&
            !!mark &&
            mark.getBoundingClientRect().top >= source.getBoundingClientRect().bottom;

        return drops || [find('keyContext'), source].some((text) => !!text && lines(text) > 1);
    }, id);

// Counts every placeholder the page ever draws, from now on.
const countGhosts = (page: Page) =>
    page.evaluate(() => {
        const seen = new Set<string>();
        const watch = new MutationObserver(() => {
            for (const ghost of document.querySelectorAll<HTMLElement>('[data-coming]')) {
                seen.add(ghost.dataset.coming ?? '');
            }
        });

        watch.observe(document.body, { childList: true, subtree: true, attributes: true });
        Object.assign(window, { replayGhosts: seen });
    });

const ghostsSeen = (page: Page) =>
    page.evaluate(() => (window as unknown as { replayGhosts: Set<string> }).replayGhosts.size);

// A placeholder leaves with a fade and is gone after it.
const LEAVE_MS = 3000;

const noGhosts = async (page: Page) => {
    await page
        .waitForFunction(() => !document.querySelector('[data-coming]'), null, {
            timeout: LEAVE_MS,
        })
        .catch(() => {});
    assert.deepEqual(await ghosts(page), []);
};

// Plays turn 1 with the stream held at its first card, runs `atHold`, then
// lets the rest go.
const heldAtFirstCard = async (session: Session, atHold: () => Promise<void>) => {
    const held = new Promise((resolve) => session.player.once('held', resolve));
    const release = session.player.holdNext(created);
    const played = playTurn(session, 1);

    await within('the first card held', held);
    await settle(session.page);
    await atHold();
    release();
    await within('the turn', played, 40_000);
    await settle(session.page);
};

// Sends turn `at` and holds its stream before the first drawing line, with every
// earlier line closed. Resolves with the way to let the rest go and the turn.
const heldAtDrawing = async (session: Session, at = 1) => {
    const held = new Promise((resolve) => session.player.once('held', resolve));
    const release = session.player.holdNext((frame: Frame) => Array.isArray(frame.coming));
    const played = playTurn(session, at);

    // A stopped turn is not awaited, so its end is no fault here.
    played.catch(() => {});
    await within('the drawing line held', held);
    await settle(session.page);
    await still(session.page);

    return { release, played };
};

// What the canvas tells assistive technology of the cards on their way.
const statusWords = (page: Page) => page.locator('[class*="comingStatus"]').textContent();

const scrollTop = (page: Page) =>
    page.evaluate(
        () => document.querySelector('[data-board-foot]')!.parentElement!.parentElement!.scrollTop,
    );

// Waits until the view has held still for 300 ms. It glides by script, which
// getAnimations() does not see.
const restedView = async (page: Page) => {
    await settle(page);

    let last = -1;

    for (let top = await scrollTop(page); top !== last; top = await scrollTop(page)) {
        last = top;
        await page.waitForTimeout(300);
    }
};

// `chart` with a second copy of its card, so that the canvas it leaves has no
// room beside its cards.
const twoCharts = (): Scenario => {
    const chart = loadScenario('chart');
    const [segment] = chart.turns[0]!.segments;
    const copy = <T>(one: T): T =>
        JSON.parse(JSON.stringify(one).replaceAll(CHART, `${CHART}_copy`)) as T;

    segment!.frames = segment!.frames
        .flatMap((frame) => (created(frame) ? [frame, copy(frame)] : [frame]))
        .map((frame, seq) => {
            const manifest = (frame.manifest ?? frame.composition) as Manifest | undefined;

            manifest?.blocks.push(...copy(manifest.blocks));

            return { ...frame, seq };
        });

    return chart;
};

const canvasAfter = ({ turns }: Scenario): Manifest =>
    manifestAfter(
        turns.flatMap((turn) => turn.segments.flatMap((segment) => segment.frames)),
        null,
    )!;

// `five` asked on the canvas `charts` left, expecting cards of `types`.
// It opens on a search, or on `opensOn` (withExpected).
export const followUp = (
    types: readonly Expected[],
    opensOn?: string | readonly string[],
    charts = twoCharts(),
): Scenario => {
    return withExpected(
        withComing({
            ...charts,
            name: 'chart-five',
            turns: [...charts.turns, onCanvas(loadScenario('five').turns[0]!, canvasAfter(charts))],
        }),
        types,
        opensOn,
    );
};

// `words`, which draws nothing, asked on the canvas `twoCharts` left, expecting a
// chart. Its first tool is `opensOn`, or it runs none (null).
export const undrawn = (opensOn: string | null = 'search'): Scenario => {
    const charts = twoCharts();

    return withExpected(
        {
            ...charts,
            name: 'chart-words',
            turns: [
                ...charts.turns,
                onCanvas(loadScenario('words').turns[0]!, canvasAfter(charts)),
            ],
        },
        ['line_chart'],
        opensOn,
    );
};

// `followUp` whose drawing fails once it has announced its cards, and draws none.
const failedDrawing = (): Scenario => {
    const played = followUp(['line_chart']);
    const segment = played.turns.at(-1)!.segments[0]!;
    const { frames } = segment;
    const drawing = frames.findIndex((frame) => Array.isArray(frame.coming));
    const line = frames[drawing]!;
    const rest = frames.filter((frame) => ['message.complete', 'done'].includes(frame.event));
    const canvas = canvasAfter(twoCharts());

    segment.frames = [
        ...frames.slice(0, drawing + 1),
        { ...line, status: 'failed', coming: undefined },
        ...rest.map((frame) =>
            frame.event === 'done'
                ? { ...frame, composition: { ...canvas, revision: canvas.revision + 1 } }
                : frame,
        ),
    ].map((frame, seq) => ({ ...frame, seq }));

    return { ...played, name: 'failed-drawing' };
};

const CHART = 'cmp_replay_chart_c1';

const FIVE = ['cmp_replay_five_c1', 'cmp_replay_five_c2', 'cmp_replay_five_c3'];

// The scroll position of the classic canvas, and whether card `id` is in view.
export const canvasView = (page: Page, id: string) =>
    page.evaluate((card) => {
        const canvas = document.querySelector<HTMLElement>('[class*="canvasContent"]');
        const box = canvas?.getBoundingClientRect();
        const at = document.querySelector(`[data-card-id="${card}"]`)?.getBoundingClientRect();

        return {
            scrollTop: canvas?.scrollTop ?? null,
            inView: !!box && !!at && at.top < box.bottom && at.bottom > box.top,
        };
    }, id);

// The card of `followUp` on one chart that a narrower canvas moves furthest down.
const HELD = FIVE[2]!;

/** The card `eight`'s last turn draws below the view. */
export const EIGHT_LAST = 'cmp_replay_eight_c7';

/** The classic canvas once `eight` has played without placeholder members, as
 *  "eight plays on classic" leaves it; read anew when that test did not
 *  run first. */
export const todayView: { eight?: Awaited<ReturnType<typeof canvasView>> } = {};

// Where the view stands against card `id`: how far the card's top is under the
// view's, how far its foot is above the prompt, and its place on the board.
const inView = (page: Page, id: string) =>
    page.evaluate((card) => {
        const foot = document.querySelector('[data-board-foot]')!;
        const board = foot.parentElement!;
        const view = board.parentElement!.getBoundingClientRect();
        const box = document.querySelector(`[data-card-id="${card}"]`)!.getBoundingClientRect();

        return {
            above: Math.round(box.top - view.top),
            below: Math.round(view.bottom - foot.getBoundingClientRect().height - box.bottom),
            row: Math.round(box.top - board.getBoundingClientRect().top),
        };
    }, id);

// The `Source` line of card HELD, in the first row, opens the panel its reader
// had closed, whose width moves the card to the second row. With `sliding`, the
// panel's button opens it and the line is pressed on its way. `meanwhile` runs
// as the panel opens. The view goes to the card in one move, or `stays` where
// the reader put it.
const moreInfo = (
    name: string,
    {
        stays = false,
        sliding = false,
        meanwhile,
    }: { stays?: boolean; sliding?: boolean; meanwhile?: (page: Page) => Promise<void> },
): Regression => ({
    name,
    layout: 'prompt',
    scenario: () => followUp(['line_chart'], undefined, loadScenario('chart')),
    run: async (session) => {
        const { page } = session;
        const card = page.locator(`[data-card-id="${HELD}"]`);

        await page.setViewportSize({ width: 1440, height: 700 });
        await playTurn(session, 1);
        await playTurn(session, 2, { segmentMs: 40_000 });
        await page.getByRole('button', { name: 'Session panel' }).click();
        await restedView(page);
        await still(page);
        await page.evaluate(() => {
            document.querySelector('[data-board-foot]')!.parentElement!.parentElement!.scrollTop =
                0;
        });

        const before = await inView(page, HELD);

        // Each turn the view takes on its way, as the sign of its moves.
        await page.evaluate(() => {
            const view = document.querySelector('[data-board-foot]')!.parentElement!.parentElement!;
            const turns: number[] = [];
            let last = view.scrollTop;

            view.addEventListener('scroll', () => {
                const sign = Math.sign(view.scrollTop - last);

                last = view.scrollTop;
                if (sign !== 0 && turns.at(-1) !== sign) turns.push(sign);
            });
            Object.assign(window, { replayTurns: turns });
        });

        if (sliding) {
            await page.getByRole('button', { name: 'Session panel' }).click();
            await page.waitForTimeout(100);
        }

        await card
            .getByRole('button', { name: /^Source/ })
            .first()
            .click();
        await meanwhile?.(page);

        const left = await scrollTop(page);

        // The columns follow the panel within 250 ms of its rest, and the
        // cards measure themselves after that.
        await page.waitForTimeout(1500);
        await restedView(page);
        await still(page);

        const after = await inView(page, HELD);

        assert.ok(
            after.row > before.row + 100,
            `the card moves down, ${before.row} to ${after.row}`,
        );

        if (stays) {
            assert.equal(await scrollTop(page), left);
            assert.ok(after.below < 0, 'the card is out of view');
        } else {
            assert.ok(after.above >= 0 && after.below >= 0, JSON.stringify(after));
            assert.deepEqual(
                await page.evaluate(
                    () => (window as unknown as { replayTurns: number[] }).replayTurns,
                ),
                [1],
            );
        }

        clean(session);
    },
});

// A question on the canvas `twoCharts` left whose expected card never comes. Its
// first tool is `opensOn`, or it runs none (null), which outlines nothing. The
// outline scrolls the view, unless the window is tall enough to show it
// (`unmoved`). The view starts at `from`. `meanwhile` runs while the
// outline stands, and the turn then ends, or is stopped. The view then goes
// `back` to where it was, or `stays`. With `fails` the turn announces its cards,
// which take the outline's place, and then draws none.
const noCard = (
    name: string,
    {
        view,
        height = 900,
        from = 0,
        stop = false,
        opensOn,
        fails = false,
        meanwhile,
    }: {
        view: 'back' | 'stays' | 'unmoved';
        height?: number;
        from?: number;
        stop?: boolean;
        opensOn?: string | null;
        fails?: boolean;
        meanwhile?: (page: Page) => Promise<void>;
    },
): Regression => ({
    name,
    layout: 'prompt',
    scenario: () => (fails ? failedDrawing() : undrawn(opensOn)),
    run: async (session) => {
        const { page, player } = session;

        await page.setViewportSize({ width: 1440, height });

        await playTurn(session, 1);
        await still(page);
        await page.evaluate((top) => {
            document.querySelector('[data-board-foot]')!.parentElement!.parentElement!.scrollTop =
                top;
        }, from);

        const stood = await placeOf(page, CHART);
        const before = await scrollTop(page);

        assert.equal(before, from);

        const held = new Promise((resolve) => player.once('held', resolve));
        const release = player.holdNext((frame) => frame.event === 'done');
        const played = playTurn(session, 2);

        played.catch(() => {});
        await within('the end held', held);
        await restedView(page);
        assert.deepEqual(
            (await ghosts(page)).map((ghost) => ghost.id),
            fails ? ['s13.0', 's13.1', 's13.2'] : opensOn === null ? [] : ['expected.0'],
        );

        const moved = await scrollTop(page);

        assert.equal(moved > before, view !== 'unmoved');
        await meanwhile?.(page);
        await restedView(page);

        const left = await scrollTop(page);

        if (stop) {
            await page.getByRole('button', { name: 'Stop', exact: true }).click();
        } else {
            release();
            await within('the turn', played);
        }

        await noGhosts(page);
        await restedView(page);
        assert.equal(await scrollTop(page), view === 'back' ? before : left);

        // A view that stays is one that going back would have moved.
        if (view === 'stays') assert.notEqual(left, before);

        assert.deepEqual(await placeOf(page, CHART), stood);
        assert.equal((await shownCards(page)).length, 2);
        clean(session);
    },
});

export const PLACEHOLDERS: Regression[] = [
    {
        // The classic layout draws no placeholder, and scrolls to a card that
        // lands off view as it does without the members.
        name: 'placeholders leave today’s canvas as it was',
        layout: 'classic',
        scenario: () => withComing(loadScenario('eight')),
        run: async (session) => {
            const { page, player } = session;

            await countGhosts(page);

            for (const at of player.scenario.turns.keys()) await playTurn(session, at + 1);

            const shown = await canvasView(page, EIGHT_LAST);
            const ghostCount = await ghostsSeen(page);

            if (!todayView.eight) {
                const plain = await openStudio(
                    session.browser,
                    session.siteUrl,
                    loadScenario('eight'),
                    'classic',
                );

                try {
                    for (const at of plain.player.scenario.turns.keys()) {
                        await playTurn(plain, at + 1);
                    }

                    todayView.eight = await canvasView(plain.page, EIGHT_LAST);
                } finally {
                    await plain.close();
                }
            }

            assert.deepEqual(
                { ghosts: ghostCount, ...shown },
                { ghosts: 0, ...todayView.eight, inView: true },
            );
            clean(session);
        },
    },
    {
        // The running line's placeholders show, each card lands where its
        // placeholder stood, at its width, and none is left once the turn
        // ends. A key number's placeholder holds one line each of caption and
        // source (src/lib/studio/statFit.ts states the rule), so the card lands
        // a row taller where one of them wraps or the Built with mark drops
        // under the source, and the rows under it move down by as much as the
        // rows above them grew.
        name: 'each card lands in its placeholder and none is left',
        layout: 'prompt',
        scenario: () => withComing(loadScenario('five')),
        run: async (session) => {
            const { page } = session;
            let stood: Awaited<ReturnType<typeof ghosts>> = [];

            await heldAtFirstCard(session, async () => {
                await still(page);
                stood = await ghosts(page);
            });
            assert.deepEqual(
                stood.map((ghost) => ghost.id),
                ['s13.0', 's13.1', 's13.2'],
            );
            await still(page);

            // Each placeholder's announced type, from the running lines.
            const kinds = new Map(
                session.player.scenario.turns
                    .flatMap((turn) => turn.segments.flatMap((segment) => segment.frames))
                    .flatMap((frame) => (Array.isArray(frame.coming) ? frame.coming : []))
                    .map((one: { placeholder_id: string; type: string }) => [
                        one.placeholder_id,
                        one.type,
                    ]),
            );

            // A cell is 20 px at a 16 px root (useGridCell).
            const cell = await page.evaluate(
                () => (parseFloat(getComputedStyle(document.documentElement).fontSize) * 20) / 16,
            );
            const landed = await Promise.all(
                stood.map(async (ghost, index) => ({
                    ghost,
                    place: (await placeOf(page, FIVE[index]!))!,
                    wraps: await footWraps(page, FIVE[index]!),
                })),
            );
            // How far the cards above placeholder `at` pushed its card down,
            // which is what the rows over its own columns grew by.
            const shiftOf = (at: (typeof stood)[number]) => {
                const above = landed.filter(
                    ({ ghost }) =>
                        ghost.top < at.top &&
                        ghost.left < at.left + at.width &&
                        at.left < ghost.left + ghost.width,
                );
                const tallest = (heights: number[]) => Math.max(...heights);

                return [...new Set(above.map(({ ghost }) => ghost.top))]
                    .map((top) => above.filter(({ ghost }) => ghost.top === top))
                    .reduce(
                        (sum, row) =>
                            sum +
                            tallest(row.map(({ place }) => place.height)) -
                            tallest(row.map(({ ghost }) => ghost.height)),
                        0,
                    );
            };

            for (const { ghost, place, wraps } of landed) {
                const shift = shiftOf(ghost);
                const taller = place.height - ghost.height;
                const spare = kinds.get(ghost.id) === 'stat_card' && wraps ? cell : 0;

                assert.deepEqual([place.left, place.width], [ghost.left, ghost.width], ghost.id);
                assert.ok(
                    Math.abs(place.top - ghost.top - shift) <= 1,
                    `${ghost.id} stood at ${ghost.top} px, its card at ${place.top}, shift ${shift}`,
                );
                assert.ok(
                    taller <= spare + 1,
                    `${ghost.id} held ${ghost.height} px and its card took ${place.height}`,
                );
            }

            await noGhosts(page);
            clean(session);
        },
    },
    {
        name: 'Stop leaves no placeholder',
        layout: 'prompt',
        scenario: () => withComing(loadScenario('five')),
        run: async (session) => {
            const { page, player } = session;
            const held = new Promise((resolve) => player.once('held', resolve));

            player.holdNext(created);
            void playTurn(session, 1).catch(() => {});
            await within('the first card held', held);
            await visible(page, 'Stop').waitFor({ timeout: SHOW_MS });
            assert.equal((await ghosts(page)).length, 3);
            await page.getByRole('button', { name: 'Stop', exact: true }).click();
            await settle(page);
            await noGhosts(page);
            clean(session);
        },
    },
    {
        // The outline outlives the line that carried it, named as a guess and
        // not announced, and the first card lands where it stood.
        name: 'an expected card is outlined by its kind and the first card takes its place',
        layout: 'prompt',
        scenario: () => withExpected(withComing(loadScenario('five')), ['stat_card']),
        run: async (session) => {
            const { page } = session;
            const { release, played } = await heldAtDrawing(session);
            const [outline, ...others] = await ghosts(page);

            assert.deepEqual(
                [outline?.id, outline?.label, others.length],
                ['expected.0', 'Key number', 0],
            );
            assert.deepEqual(await waitsBy(page), ['opacity'], 'the sketch stands still');
            assert.equal(await statusWords(page), '');
            release();
            await within('the turn', played, 40_000);
            await settle(page);
            await still(page);

            const place = await placeOf(page, FIVE[0]!);

            assert.deepEqual(
                { left: place?.left, top: place?.top },
                { left: outline?.left, top: outline?.top },
            );
            await noGhosts(page);
            clean(session);
        },
    },
    {
        name: 'Stop leaves no expected card’s outline',
        layout: 'prompt',
        scenario: () => withExpected(withComing(loadScenario('five')), ['line_chart']),
        run: async (session) => {
            const { page } = session;

            await heldAtDrawing(session);
            assert.equal((await ghosts(page)).length, 1);
            await page.getByRole('button', { name: 'Stop', exact: true }).click();
            await settle(page);
            await noGhosts(page);
            clean(session);
        },
    },
    {
        // Below a card, the outline scrolls into view once. The announced
        // cards take its place with the view left where it is, and the card
        // above keeps its place throughout.
        name: 'an expected card is outlined below the canvas’s cards and moves none of them',
        layout: 'prompt',
        scenario: () => followUp(['line_chart']),
        run: async (session) => {
            const { page, player } = session;

            await playTurn(session, 1);
            await still(page);

            const stood = await placeOf(page, CHART);
            const before = await scrollTop(page);
            const { release, played } = await heldAtDrawing(session, 2);
            const [outline, ...others] = await ghosts(page);

            assert.deepEqual(
                [outline?.id, outline?.label, others.length],
                ['expected.0', 'Line chart', 0],
            );
            assert.ok(stood && outline && outline.top >= stood.top + stood.height);
            assert.deepEqual(await placeOf(page, CHART), stood);
            assert.ok((await scrollTop(page)) > before, 'the view goes to the outline');

            await keepGhosts(page);

            // A view moved without the reader's hand shows whether the batch
            // moves it again.
            await page.evaluate(() => {
                document.querySelector(
                    '[data-board-foot]',
                )!.parentElement!.parentElement!.scrollTop = 0;
            });

            const held = new Promise((resolve) => player.once('held', resolve));
            const go = player.holdNext(created);

            release();
            await within('the first card held', held);
            await settle(page);
            await still(page);

            const announced = await ghosts(page);

            // The guess became the first of them in the element that drew it.
            assert.deepEqual(
                announced.map((ghost) => ghost.id),
                ['s13.0', 's13.1', 's13.2'],
            );
            assert.match(announced[0]!.label, / · drawing$/);
            assert.deepEqual(await keptGhosts(page), [0]);
            assert.deepEqual([announced[0]!.left, announced[0]!.top], [outline.left, outline.top]);
            assert.deepEqual(await placeOf(page, CHART), stood);
            assert.equal(await scrollTop(page), 0);
            go();
            await within('the turn', played, 40_000);
            await settle(page);
            await still(page);
            assert.deepEqual(await placeOf(page, CHART), stood);

            const place = await placeOf(page, FIVE[0]!);

            assert.deepEqual([place?.left, place?.top], [outline.left, outline.top]);
            await noGhosts(page);
            clean(session);
        },
    },
    {
        // Beside a lone chart the outline is in sight, so the search leaves the
        // view where it is, a little below the sheet's top. The outline fills
        // the chart's line, so the two are sized together. The window is short
        // enough for the sheet to scroll and tall enough to show the chart.
        name: 'an expected card beside the only chart moves neither it nor the view',
        layout: 'prompt',
        scenario: () => followUp(['line_chart'], undefined, loadScenario('chart')),
        run: async (session) => {
            const { page } = session;
            const from = 20;

            await page.setViewportSize({ width: 1440, height: 740 });
            await playTurn(session, 1);
            await still(page);

            await page.evaluate((top) => {
                document.querySelector(
                    '[data-board-foot]',
                )!.parentElement!.parentElement!.scrollTop = top;
            }, from);
            assert.equal(await scrollTop(page), from);

            const stood = await placeOf(page, CHART);
            const { release, played } = await heldAtDrawing(session, 2);

            await restedView(page);

            const [outline, ...others] = await ghosts(page);

            assert.deepEqual([outline?.id, others.length], ['expected.0', 0]);
            assert.ok(stood && outline);
            assert.equal(outline.top, stood.top);

            const joined = await placeOf(page, CHART);

            assert.deepEqual([joined?.left, joined?.top], [stood.left, stood.top]);
            assert.ok(joined && outline.left >= joined.left + joined.width);
            assert.equal(await scrollTop(page), from);

            release();
            await within('the turn', played, 40_000);
            await settle(page);
            await still(page);

            const place = await placeOf(page, FIVE[0]!);

            const beside = await placeOf(page, CHART);

            // A key number came where a chart was outlined, so the line is
            // sized for the two of them. Both stay on it, as far apart.
            assert.ok(place && beside);
            assert.deepEqual([beside.left, beside.top], [stood.left, stood.top]);
            assert.equal(place.top, outline.top);
            assert.equal(
                place.left - (beside.left + beside.width),
                outline.left - (joined.left + joined.width),
            );
            assert.equal(place.left + place.width, outline.left + outline.width);
            await noGhosts(page);
            clean(session);
        },
    },
    {
        // A window tall enough for the outline and too short for the three
        // cards that follow it.
        name: 'the cards after an expected card that moved no view are brought into view',
        layout: 'prompt',
        scenario: () => followUp(['line_chart']),
        run: async (session) => {
            const { page, player } = session;

            await page.setViewportSize({ width: 1440, height: 1250 });
            await playTurn(session, 1);

            const { release } = await heldAtDrawing(session, 2);

            await restedView(page);
            assert.equal((await ghosts(page)).length, 1);
            assert.equal(await scrollTop(page), 0);

            const held = new Promise((resolve) => player.once('held', resolve));

            player.holdNext(created);
            release();
            await within('the first card held', held);
            await restedView(page);
            assert.ok((await scrollTop(page)) > 0);
            clean(session);
        },
    },
    noCard('an expected card that never comes gives back the view it took', { view: 'back' }),
    noCard('Stop gives back the view an expected card took', { view: 'back', stop: true }),
    noCard('a drawing that fails gives back the view its outline took', {
        view: 'back',
        height: 600,
        from: 60,
        fails: true,
    }),
    noCard('a drawing that fails leaves a view the reader scrolled', {
        view: 'stays',
        fails: true,
        meanwhile: async (page) => {
            await page.mouse.move(700, 300);
            await page.mouse.wheel(0, -120);
        },
    }),
    noCard('an expected card that never comes leaves a view the reader scrolled', {
        view: 'stays',
        meanwhile: async (page) => {
            await page.mouse.move(700, 300);
            await page.mouse.wheel(0, -120);
        },
    }),
    noCard('an expected card that never comes leaves a view the reader jumped to a card', {
        view: 'stays',
        // The jump goes to the chart's top, so the view starts below it.
        height: 600,
        from: 60,
        // The session panel's row for the card.
        meanwhile: (page) =>
            page
                .locator('button:not([data-card-select])')
                .filter({ hasText: /^Gross disbursements to Nigeria/, visible: true })
                .first()
                .click(),
    }),
    noCard('an expected card in view moves nothing when it never comes', {
        view: 'unmoved',
        height: 1500,
    }),
    noCard('a follow-up that runs no tool outlines no expected card and moves nothing', {
        view: 'unmoved',
        opensOn: null,
    }),
    moreInfo('More Info brings its card into view on the rows the panel leaves', {}),
    moreInfo(
        'More Info pressed as the panel slides brings its card into view on the rows it leaves',
        {
            sliding: true,
        },
    ),
    moreInfo('More Info leaves a view the reader scrolls as the panel opens', {
        stays: true,
        meanwhile: async (page) => {
            await page.mouse.move(500, 300);
            await page.mouse.wheel(0, 60);
            await page.waitForTimeout(200);
        },
    }),
    {
        // The outline comes with the search, not with the recall that starts
        // ahead of it in the same response.
        name: 'a follow-up outlines its expected card, and takes the view, once a search starts',
        layout: 'prompt',
        scenario: () => followUp(['line_chart'], ['recall', 'search']),
        run: async (session) => {
            const { page, player } = session;

            await playTurn(session, 1);
            await still(page);

            const held = new Promise((resolve) => player.once('held', resolve));
            const search = player.holdNext((frame) => !!frame.tool);
            const played = playTurn(session, 2);

            played.catch(() => {});
            await within('the first tool line held', held);
            await restedView(page);
            assert.deepEqual(
                (await ghosts(page)).map((ghost) => ghost.id),
                [],
            );
            assert.equal(await scrollTop(page), 0);

            const drawing = new Promise((resolve) => player.once('held', resolve));

            player.holdNext((frame) => Array.isArray(frame.coming));
            search();
            await within('the drawing line held', drawing);
            await restedView(page);
            assert.equal((await ghosts(page)).length, 1);
            assert.ok((await scrollTop(page)) > 0);
            clean(session);
        },
    },
    {
        // The turn reads a card on show before it looks for data. Nothing is
        // outlined for the reading, and the outline then stands until the
        // announced cards take its place.
        name: 'a follow-up that opens on another tool outlines its expected card at the search after it',
        layout: 'prompt',
        scenario: () => followUp(['line_chart'], 'recall'),
        run: async (session) => {
            const { page, player } = session;

            await playTurn(session, 1);
            await still(page);

            const stood = await placeOf(page, CHART);

            await countGhosts(page);

            const reached = new Promise((resolve) => player.once('held', resolve));
            const search = player.holdNext((frame) => frame.tool === 'search');
            const played = playTurn(session, 2);

            played.catch(() => {});
            await within('the search held', reached);
            await restedView(page);
            assert.equal(await ghostsSeen(page), 0, 'the recall outlines nothing');
            assert.equal(await scrollTop(page), 0);

            const drawing = new Promise((resolve) => player.once('held', resolve));
            const release = player.holdNext((frame) => Array.isArray(frame.coming));

            search();
            await within('the drawing line held', drawing);
            await restedView(page);
            assert.deepEqual(
                (await ghosts(page)).map((ghost) => ghost.id),
                ['expected.0'],
            );

            const held = new Promise((resolve) => player.once('held', resolve));
            const go = player.holdNext(created);

            release();
            await within('the first card held', held);
            await restedView(page);
            assert.deepEqual(
                (await ghosts(page)).map((ghost) => ghost.id),
                ['s13.0', 's13.1', 's13.2'],
            );
            assert.ok((await scrollTop(page)) > 0, 'the cards are in view');
            go();
            await within('the turn', played, 40_000);
            await still(page);
            assert.deepEqual(await placeOf(page, CHART), stood);
            await noGhosts(page);
            clean(session);
        },
    },
    {
        name: 'an error frame leaves no placeholder',
        layout: 'prompt',
        scenario: () => {
            // The five question's stream to its first drawing line, then the
            // error the error recording ended on.
            const five = withComing(loadScenario('five'));
            const frames = five.turns[0]!.segments[0]!.frames;
            const drawing = frames.findIndex(
                (frame) => frame.event === 'activity.step' && frame.coming,
            );
            const error = loadScenario('error').turns[0]!.segments[0]!.frames.find(
                (frame) => frame.event === 'error',
            )!;

            return {
                ...five,
                name: 'five-error',
                turns: [
                    {
                        question: five.turns[0]!.question,
                        segments: [
                            { frames: [...frames.slice(0, drawing + 1), { ...error, seq: 99 }] },
                        ],
                    },
                ],
            };
        },
        run: async (session) => {
            const { page, player } = session;
            const held = new Promise((resolve) => player.once('held', resolve));
            const release = player.holdNext((frame) => frame.event === 'error');
            const played = playTurn(session, 1);

            await within('the error held', held);
            await settle(page);
            assert.equal((await ghosts(page)).length, 3);
            release();
            await within('the turn', played);
            await settle(page);
            await noGhosts(page);
            clean(session);
        },
    },
    {
        // A waiting plan shows one Planned placeholder; once its drawing line
        // opens, the line's own placeholders stand in its place.
        name: 'a plan’s Planned placeholder gives way to its drawing ones',
        layout: 'prompt',
        scenario: () => withComing(loadScenario('plan')),
        run: async (session) => {
            const { page, player } = session;
            const labels = async () => (await ghosts(page)).map((ghost) => ghost.label);
            let waiting: string[] = [];
            let drawing: string[] = [];

            await playTurn(session, 1, {
                atPause: async (_, segment) => {
                    if (segment !== 2) return;

                    await settle(page);
                    waiting = await labels();

                    const held = new Promise((resolve) => player.once('held', resolve));
                    const release = player.holdNext(created);

                    void held.then(async () => {
                        await settle(page);
                        drawing = await labels();
                        release();
                    });
                },
            });

            assert.deepEqual(waiting, ['Planned']);
            assert.ok(drawing.length > 0, 'the drawing placeholders show');
            assert.deepEqual(
                drawing.filter((label) => label === 'Planned'),
                [],
                `no Planned placeholder beside the drawing ones: ${drawing.join(', ')}`,
            );
            assert.deepEqual((await shownCards(page)).length, 2);
            await noGhosts(page);
            clean(session);
        },
    },
];
