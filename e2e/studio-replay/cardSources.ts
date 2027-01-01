/**
 * How a card's bottom bar holds its source's name: a number, a chart and a
 * table, each with and without a line for what its data leaves out, drawn once
 * for every name in NAMES at desktop and phone width. Every check reads the
 * geometry the reader sees.
 */
import assert from 'node:assert/strict';

import type { Page } from 'playwright-core';

import { playTurn, settle } from './page.ts';
import { clean, created, type Regression, turnOf } from './regressions.ts';
import type { Frame, Manifest, Scenario } from './scenario.ts';

const NAMES = [
    'ONE Data Climate Finance',
    'OECD Climate-related Development Finance',
    'UNFCCC Biennial Transparency Reports',
    'Joint Report on Multilateral Development Banks’ Climate Finance, with the annexes for low-income economies, 2024',
];
const LEFT_OUT = 'No figures for Italy, Portugal or Spain in the latest year of the period shown.';

// A recorded card of each kind, by its turn's fixture and its id.
const CARDS = {
    number: ['five', 'cmp_replay_five_c1'],
    chart: ['five', 'cmp_replay_five_c4'],
    table: ['eight', 'cmp_replay_eight_c2'],
} as const;

export type SourcedCard = {
    kind: keyof typeof CARDS;
    source: string;
    title?: string;
    leftOut?: string;
};

type Provenance = {
    sources: { name: string }[];
    citation: string;
    warnings: unknown[];
};

type Payload = {
    component_id: string;
    provenance: Provenance;
    description?: unknown;
    component: { title: { text: string } };
};

const frameOf = ({ kind, source, title, leftOut }: SourcedCard, id: string): Frame => {
    const [fixture, recorded] = CARDS[kind];
    const frame = turnOf(fixture)
        .segments.flatMap((segment) => segment.frames)
        .find((one) => created(one) && one.component_id === recorded)!;
    const payload = frame.payload as Payload;
    const [cited] = payload.provenance.sources;
    const provenance = {
        ...payload.provenance,
        sources: [{ ...cited, name: source }],
        citation: `${source} (2026), via the Development Finance Observatory`,
        warnings: leftOut ? [{ kind: 'coverage_gap', detail: leftOut }] : [],
    };

    return {
        ...frame,
        component_id: id,
        provenance,
        payload: {
            ...payload,
            component_id: id,
            provenance,
            component: {
                ...payload.component,
                ...(title && { title: { ...payload.component.title, text: title } }),
            },
        },
        fact_summary: {
            ...(frame.fact_summary as object),
            component_id: id,
            attribution: { label: `${source} · 1 indicator`, source_count: 1, indicator_count: 1 },
        },
    };
};

/** One answer that draws `cards` in order, each under the id `idOf` gives its
 *  place. */
export const sourcedCards = (cards: readonly SourcedCard[]): Scenario => {
    const turn = turnOf('five');
    const [segment] = turn.segments;
    const { frames } = segment!;
    const done = frames.at(-1)!;
    const manifest = done.composition as Manifest;
    const drawn = cards.map((card, at) => frameOf(card, idOf(at)));
    const canvas = {
        ...manifest,
        revision: 1,
        blocks: drawn.map((frame) => ({
            component_id: String(frame.component_id),
            revision: 1,
            type: frame.type,
            title: (frame.payload as Payload).component.title.text,
            pinned: false,
        })),
        counts: {
            all: cards.length,
            stats: cards.filter(({ kind }) => kind === 'number').length,
            charts: cards.filter(({ kind }) => kind === 'chart').length,
            tables: cards.filter(({ kind }) => kind === 'table').length,
            notes: 0,
        },
    };

    segment!.frames = [
        ...drawn,
        { event: 'composition.updated', seq: 0, manifest: canvas },
        frames.find((frame) => frame.event === 'message.complete')!,
        { ...done, composition: canvas },
    ].map((frame, seq) => ({ ...frame, seq }));

    return { name: 'card-sources', description: 'Cards by the length of a name.', turns: [turn] };
};

const idOf = (at: number) => `cmp_replay_source_c${at + 1}`;

const GRID: SourcedCard[] = (['number', 'chart', 'table'] as const).flatMap((kind) =>
    [undefined, LEFT_OUT].flatMap((leftOut) =>
        NAMES.map((source) => ({ kind, source, leftOut, title: 'Climate finance, 2024' })),
    ),
);

/** Each card's bottom bar as laid out, in px. */
export const bars = (page: Page) =>
    page.evaluate(() =>
        [...document.querySelectorAll<HTMLElement>('[data-card-id]')]
            .filter((slot) => slot.checkVisibility())
            .map((slot) => {
                const card = slot.querySelector('article')!;
                const box = card.getBoundingClientRect();
                const bar = card.querySelector('button[title="More Info"]:has(svg)')!;
                const mark = [...card.querySelectorAll('span')].find(
                    (one) => one.firstChild?.nodeValue === 'Built with',
                )!;
                const words = document.createTreeWalker(bar, NodeFilter.SHOW_TEXT);
                const range = document.createRange();
                let name = '';

                // The bar's last words are the name, after a lead that is
                // read out and not shown.
                while (words.nextNode()) {
                    if (words.currentNode.nodeValue!.trim()) {
                        range.selectNodeContents(words.currentNode);
                        name = words.currentNode.nodeValue!;
                    }
                }

                const lines = [...range.getClientRects()];
                const last = lines.at(-1)!;
                const logo = mark.getBoundingClientRect();

                // Every box from the name to the card that cuts the name, by
                // a scroll width past its own or by an ellipsis.
                const cuts: string[] = [];

                for (
                    let one: Element = range.startContainer.parentElement!;
                    one !== slot;
                    one = one.parentElement!
                ) {
                    const style = getComputedStyle(one);
                    const edge = one.getBoundingClientRect();
                    const clips = style.display !== 'inline' && style.overflow !== 'visible';

                    if (one.scrollWidth > one.clientWidth + 1 && style.display !== 'inline') {
                        cuts.push(`${one.tagName} is ${one.scrollWidth} in ${one.clientWidth}`);
                    }

                    if (style.textOverflow === 'ellipsis') {
                        cuts.push(`${one.tagName} ends in an ellipsis`);
                    }

                    if (
                        clips &&
                        lines.some(
                            (line) =>
                                line.bottom > edge.bottom + 0.5 ||
                                line.top < edge.top - 0.5 ||
                                line.right > edge.right + 0.5,
                        )
                    ) {
                        cuts.push(`${one.tagName} clips a line`);
                    }
                }

                // Whether the foot runs into the card's content over it.
                const foot = card.lastElementChild!;
                const covered =
                    foot.previousElementSibling!.getBoundingClientRect().bottom >
                    foot.getBoundingClientRect().top + 0.5;

                return {
                    id: slot.dataset.cardId!,
                    name,
                    lines: new Set(lines.map((line) => Math.round(line.bottom))).size,
                    cuts,
                    covered,
                    top: box.top,
                    height: box.height,
                    width: box.width,
                    markTop: logo.top,
                    // The mark's distance from the card's foot, its place on
                    // the name's last line, and its room beside the name.
                    markFoot: box.bottom - logo.bottom,
                    level: logo.top >= last.top - 1 && logo.bottom <= last.bottom + 1,
                    beside: Math.max(...lines.map((line) => line.right)) <= logo.left,
                };
            }),
    );

const readsInFull = async (page: Page) => {
    const shown = await bars(page);
    const foot = shown[0]!.markFoot;

    for (const [at, { kind, source, leftOut }] of GRID.entries()) {
        const bar = shown.find(({ id }) => id === idOf(at));
        const what = `the ${kind}${leftOut ? ' with a left-out line' : ''} from ${source}`;

        assert.ok(bar, `${what} is on the canvas`);

        const { name, cuts, covered, level, beside } = bar;

        assert.deepEqual(
            { name, cuts, covered, level, beside },
            { name: source, cuts: [], covered: false, level: true, beside: true },
            what,
        );
        assert.ok(
            foot > 0 && Math.abs(bar.markFoot - foot) < 0.5,
            `${what} holds its mark ${bar.markFoot} px over its edge, and the first card ${foot}`,
        );
    }

    // Cards of one height on one line show their marks on one line.
    const twins = shown.flatMap((one, at) =>
        shown
            .slice(at + 1)
            .filter(
                (two) =>
                    Math.abs(one.top - two.top) < 0.5 && Math.abs(one.height - two.height) < 0.5,
            )
            .map((two) => Math.abs(one.markTop - two.markTop)),
    );

    assert.ok(twins.every((gap) => gap < 0.5));

    return { shown, twins };
};

const inFull = (width: number, run: (page: Page) => Promise<void>): Regression => ({
    name: `a card shows its source in full at ${width} px`,
    layout: 'prompt',
    viewport: { width, height: 900 },
    scenario: () => sourcedCards(GRID),
    run: async (session) => {
        await playTurn(session, 1);
        await settle(session.page);
        await run(session.page);
        clean(session);
    },
});

export const CARD_SOURCES: Regression[] = [
    inFull(1440, async (page) => {
        const { shown, twins } = await readsInFull(page);

        assert.ok(twins.length > 0, 'some cards of one height share a line');

        // The number card with the longest name, made as narrow as it goes,
        // takes the lines the name wraps to there.
        const at = GRID.findIndex(({ kind, source }) => kind === 'number' && source === NAMES[3]);
        const barOf = (all: typeof shown) => all.find(({ id }) => id === idOf(at))!;
        const before = barOf(shown);
        const slot = page.locator(`[data-card-id="${idOf(at)}"]`);

        await slot.hover();

        const grip = (await slot.locator('span[data-no-drag]:not([data-note])').boundingBox())!;
        const x = grip.x + grip.width / 2;
        const y = grip.y + grip.height / 2;

        await page.mouse.move(x, y);
        await page.mouse.down();
        await page.mouse.move(x - before.width / 2, y, { steps: 10 });
        await page.mouse.up();
        await settle(page);

        const after = barOf((await readsInFull(page)).shown);

        assert.ok(after.width < before.width);
        assert.ok(after.lines > before.lines);
        assert.ok(after.height > before.height);
    }),
    inFull(390, async (page) => {
        await readsInFull(page);
    }),
];
