import '../../test/serverModules.ts';

import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, test } from 'node:test';
import { pathToFileURL } from 'node:url';

import { build } from 'esbuild';

import { SPAN_DEFAULT } from '../../../components/organisms/Studio/canvas/layout.ts';
import type {
    SavedBoard,
    useSlots as UseSlots,
} from '../../../components/organisms/Studio/canvas/useSlots.ts';
import type { renderHook as RenderHook } from '../../studio/test/hookRuntime.ts';
import type { SavedConversation } from '../history.ts';
import type { Widget } from '../widgets.ts';

const { buildStudioShare, studioShareRefusal } = await import('../studioShare.ts');
const { makeStudioShare } = await import('../makeStudioShare.ts');
const { CardsRefusedError, componentPageDraft, PageLimitsError } =
    await import('../../components/sharePages.ts');

const REPO = join(import.meta.dirname, '../../../..');
const FLAGS = ['V2_COMPONENTS_ENABLED', 'V2_COMPONENT_SHARE_WRITES_ENABLED'] as const;
const before = FLAGS.map((name) => process.env[name]);

afterEach(() =>
    FLAGS.forEach((name, at) => {
        if (before[at] === undefined) delete process.env[name];
        else process.env[name] = before[at];
    }),
);

const ID = 'comp_00000000000000000000000001';
const WIDGET = {
    kind: 'chart',
    id: 'c1',
    turn: 1,
    chartType: 'line',
    title: 'Aid to Kenya',
    categories: ['2024'],
    series: [{ label: 'Kenya', values: [1] }],
    ref: { component_id: ID, revision: 2 },
};
const saved = {
    id: 'conv-1',
    sessionId: null,
    title: 'Aid',
    updatedAt: 1,
    messages: [],
    widgets: [WIDGET],
    activity: [],
    turnCount: 1,
    pinnedIds: [],
    removedIds: [],
    layout: {},
    textCards: [],
    theme: { font: 'other' },
} as unknown as SavedConversation;

// A share of v2 components reads no legacy slot.
const deps = {
    shares: {
        base: 'https://apis.example',
        fetch: async () => assert.fail('a legacy slot was read'),
        nameCaller: () => {},
    },
};

test('a live share a page cannot hold names the card, and its snapshot stores every card', async () => {
    for (const name of FLAGS) process.env[name] = 'true';

    for (const kind of ['canvas', 'card'] as const) {
        const request = { saved, kind, cardId: 'c1' };
        const live = await buildStudioShare(deps, { ...request, mode: 'live' });

        assert.ok(live instanceof Response);
        assert.equal(live.status, 400);

        const { code, limits } = await live.json();

        assert.equal(code, 'share_page_limits');
        assert.deepEqual(limits, [{ cause: 'theme' }]);

        const stored = await buildStudioShare(deps, { ...request, mode: 'snapshot' });

        assert.ok(!(stored instanceof Response));
        assert.equal(stored.kind, 'canvas');
        assert.deepEqual(stored.cards, []);
        assert.deepEqual(stored.payload.widgets, [WIDGET]);
        assert.deepEqual(stored.payload.theme, { font: 'other' });

        // The Library reads its cards from slots, so it takes no stored form.
        assert.ok(
            (await buildStudioShare(
                deps,
                { ...request, mode: 'snapshot' },
                { stored: false },
            )) instanceof Response,
        );
    }
});

test('a card stored whole says nothing of an expiry, and keeps its other warnings', async () => {
    for (const name of FLAGS) process.env[name] = 'true';

    const overlap = { code: 'places_or_donors_overlap', severity: 'warn' };
    const notKept = {
        code: 'not_kept',
        severity: 'warn',
        params: { expires_at: '2027-01-22T00:00:00Z' },
    };
    const native = { ...WIDGET, info: { warnings: [notKept, overlap] } };
    const legacy = { ...WIDGET, id: 'c2', ref: { component_id: 'cmp_a', revision: 1 } };

    for (const [kind, widgets] of [
        ['canvas', [native, legacy]],
        ['conversation', [native]],
    ] as const) {
        const share = await buildStudioShare(deps, {
            saved: { ...saved, widgets } as unknown as SavedConversation,
            kind,
            mode: 'snapshot',
        });

        assert.ok(!(share instanceof Response));
        assert.deepEqual(share.cards, []);

        const [stored] = share.payload.widgets as (typeof native)[];

        assert.deepEqual(stored, { ...native, info: { warnings: [overlap] } });
    }
});

test('a line picked for a chart of one point, which Studio draws as bars, is not shared', async () => {
    for (const name of FLAGS) process.env[name] = 'true';

    for (const [years, views] of [
        [['2024'], {}],
        [['2023', '2024'], { c1: 'chart-line' }],
    ] as const) {
        const widget = {
            ...WIDGET,
            chartType: 'bar',
            categories: years,
            series: [{ label: 'Kenya', values: years.map(() => 1) }],
        };
        const share = await buildStudioShare(deps, {
            saved: {
                ...saved,
                widgets: [widget],
                theme: undefined,
                views: { c1: 'chart-line' },
            } as unknown as SavedConversation,
            kind: 'card',
            cardId: 'c1',
            mode: 'live',
        });

        assert.ok(!(share instanceof Response));
        assert.deepEqual(share.payload.views, views);
    }
});

test("a limit only the component's own text shows names the card live, and stores a snapshot", async () => {
    for (const name of FLAGS) process.env[name] = 'true';

    const plain = { ...saved, theme: undefined };
    const refused = new PageLimitsError([{ cause: 'note_and_text', id: 'c1' }]);
    const made: { kind: string; cards: unknown[] }[] = [];

    for (const mode of ['live', 'snapshot'] as const) {
        const request = { saved: plain, kind: 'card' as const, cardId: 'c1', mode };
        const share = await buildStudioShare(deps, request);

        assert.ok(!(share instanceof Response));

        const making = makeStudioShare(request, share, async (body) => {
            if (body.cards.length) throw refused;

            made.push(body);
        });

        if (mode === 'snapshot') {
            await making;
            continue;
        }

        await assert.rejects(making, refused);

        const answer = await studioShareRefusal(request, refused).json();

        assert.equal(answer.code, 'share_page_limits');
        assert.deepEqual(answer.limits, [
            { cause: 'note_and_text', id: 'c1', title: 'Aid to Kenya' },
        ]);
    }

    assert.deepEqual(
        made.map(({ kind, cards }) => [kind, cards]),
        [['canvas', []]],
    );
});

test('a snapshot is made of components only when its cards stand in the default column', async () => {
    for (const name of FLAGS) process.env[name] = 'true';

    const rect = { col: 0, row: 0, w: 22, h: 10 };
    const cardsOf = async (board: Partial<SavedConversation>) => {
        const two = {
            ...saved,
            theme: undefined,
            widgets: [WIDGET, { ...WIDGET, id: 'c2' }],
            ...board,
        } as SavedConversation;
        const share = await buildStudioShare(deps, {
            saved: two,
            kind: 'canvas',
            cardId: undefined,
            mode: 'snapshot',
        });

        assert.ok(!(share instanceof Response));
        assert.equal((share.payload.widgets as unknown[]).length, 2);

        return share.cards.length;
    };

    // By the save's rows, and by its rects when it has none.
    assert.equal(await cardsOf({ order: [[['c1'], ['c2']]] }), 0);
    assert.equal(await cardsOf({ order: [[['c1']], [['c2']]] }), 2);
    assert.equal(await cardsOf({ layout: { c1: rect, c2: { ...rect, col: 23 } } }), 0);
    assert.equal(await cardsOf({ layout: { c1: rect, c2: { ...rect, row: 11 } } }), 2);
    // One card dragged wider.
    assert.equal(await cardsOf({ layout: { c1: rect, c2: { ...rect, row: 11, w: 30 } } }), 0);
});

// The board's hook, bundled with React's test runtime (hookRuntime.ts).
const openBoard = async () => {
    const out = await mkdtemp(join(tmpdir(), 'share-board-'));
    const outfile = join(out, 'board.mjs');

    try {
        await build({
            stdin: {
                contents: [
                    "export { useSlots } from '@/components/organisms/Studio/canvas/useSlots';",
                    "export { renderHook } from './src/lib/studio/test/hookRuntime.ts';",
                ].join('\n'),
                resolveDir: REPO,
                loader: 'ts',
            },
            absWorkingDir: REPO,
            bundle: true,
            platform: 'node',
            format: 'esm',
            outfile,
            alias: { '@': './src', react: './src/lib/studio/test/hookRuntime.ts' },
            logLevel: 'error',
        });
        Object.assign(globalThis, {
            window: globalThis,
            requestAnimationFrame: (run: () => void) => setImmediate(run),
            cancelAnimationFrame: (id: NodeJS.Immediate) => clearImmediate(id),
        });

        return (await import(pathToFileURL(outfile).href)) as {
            useSlots: typeof UseSlots;
            renderHook: typeof RenderHook;
        };
    } finally {
        await rm(out, { recursive: true, force: true });
    }
};

test('a live share keeps the size of a card, and a snapshot of a size its owner chose is stored whole', async () => {
    for (const name of FLAGS) process.env[name] = 'true';

    const { useSlots, renderHook } = await openBoard();
    const table = {
        ...WIDGET,
        kind: 'table',
        columns: ['Year', 'Aid'],
        rows: Array.from({ length: 40 }, (_, at) => [String(1980 + at), '1']),
    };
    // A card at the width it starts with, which names no size of its owner's.
    const startOf = (kind: 'chart' | 'table') => ({
        c1: { col: 0, row: 0, w: SPAN_DEFAULT[kind].w, h: 14 },
    });
    type Slots = ReturnType<typeof UseSlots>;
    const showAll = (slots: Slots) => slots.claimSize('c1');
    const tidy = (slots: Slots) => void slots.actions.tidy();
    const cases: {
        name: string;
        widget?: object;
        // The sizes the canvas holds beside the board.
        shapes?: object;
        // A saved board that is opened again.
        opened?: {
            initialLayout: ReturnType<typeof startOf>;
            initialPads?: Record<string, number>;
        };
        acts?: ((slots: Slots) => void)[];
        kept?: boolean;
    }[] = [
        { name: 'untouched', shapes: { ratios: { c1: 2 } } },
        { name: 'rows the board gave', widget: table, shapes: { shownRows: { c1: 14 } } },
        {
            name: 'Show all',
            widget: table,
            shapes: { shownRows: { c1: 40 } },
            acts: [showAll],
            kept: true,
        },
        {
            name: 'Show all, then Tidy',
            widget: table,
            shapes: { shownRows: { c1: 40 } },
            acts: [showAll, tidy],
            kept: true,
        },
        {
            name: 'Show all, then Show fewer',
            widget: table,
            shapes: { shownRows: { c1: 10 } },
            acts: [showAll, showAll],
        },
        ...(
            [
                ['ratios', 'chart'],
                ['pitches', 'chart'],
                ['shownRows', 'table'],
            ] as const
        ).map(([key, kind]) => ({
            name: `a save with no marks and ${key}`,
            widget: kind === 'table' ? table : WIDGET,
            shapes: { [key]: { c1: 20 } },
            opened: { initialLayout: startOf(kind) },
            kept: true,
        })),
        {
            name: 'a save with no marks and pads',
            opened: { initialLayout: startOf('chart'), initialPads: { c1: 2 } },
            kept: true,
        },
    ];

    for (const { name, widget = WIDGET, shapes, opened, acts = [], kept = false } of cases) {
        const sizes: Record<'ratios' | 'pitches' | 'shownRows', { c1?: number }> = {
            ratios: {},
            pitches: {},
            shownRows: {},
            ...shapes,
        };
        const props = {
            widgets: [widget] as unknown as Widget[],
            views: {},
            notes: {},
            turns: {},
            viewCols: 34,
            shapes: sizes,
            ...opened,
        };
        let board: SavedBoard | undefined;
        const onLayoutChange = (saved: SavedBoard) => {
            board = saved;
        };
        const hook = renderHook(() => useSlots({ ...props, onLayoutChange }));

        await hook.settle();

        for (const act of acts) {
            act(hook.result());
            await hook.settle();
        }

        hook.unmount();
        assert.ok(board?.layout.c1, name);

        const request = {
            saved: {
                ...saved,
                theme: undefined,
                widgets: [widget],
                ...sizes,
                ...board,
            } as unknown as SavedConversation,
            cardId: 'c1',
        };

        for (const kind of ['canvas', 'card'] as const) {
            const label = `${name}, ${kind}`;
            const live = await buildStudioShare(deps, { ...request, kind, mode: 'live' });
            const snapshot = await buildStudioShare(deps, { ...request, kind, mode: 'snapshot' });

            assert.ok(!(snapshot instanceof Response), label);

            assert.ok(!(live instanceof Response), label);

            const page = componentPageDraft(live);

            assert.ok(page && 'layout' in page, label);

            const { w, h }: { w: number; h: number } = (board as SavedBoard).layout.c1;
            const spare: number | undefined = (board as SavedBoard).pads?.c1;

            assert.deepEqual(
                page.layout,
                [
                    {
                        place: 'new_line',
                        width: w,
                        height: h,
                        ...(sizes.ratios.c1 && { plot_ratio: Math.min(sizes.ratios.c1, 6) }),
                        ...(sizes.pitches.c1 && { bar_pitch: Math.min(sizes.pitches.c1, 6) }),
                        ...(sizes.shownRows.c1 && { rows_shown: sizes.shownRows.c1 }),
                        ...(spare !== undefined && { spare_height: spare }),
                    },
                ],
                label,
            );

            if (!kept) {
                // A snapshot's page is a plain column.
                const plain = componentPageDraft(snapshot);

                assert.ok(!(plain && 'layout' in plain), label);

                continue;
            }

            // The snapshot holds the card and its size whole.
            assert.deepEqual(snapshot.cards, [], label);

            for (const [key, value] of Object.entries({ ...shapes, pads: board.pads })) {
                assert.deepEqual(snapshot.payload[key], value, label);
            }
        }
    }
});

test('a canvas that shows no card is not shared, and its conversation is', async () => {
    const off = { ...saved, theme: undefined, localIds: ['c1'], removedIds: ['c1'] };
    const note = { id: 'note', kind: 'text', body: 'A note' };

    for (const flag of ['true', 'false']) {
        for (const name of FLAGS) process.env[name] = flag;

        for (const mode of ['live', 'snapshot'] as const) {
            const malformed = { ...off, widgets: [null], textCards: {} };

            for (const board of [{ ...off, widgets: [] }, off, malformed]) {
                const answer = await buildStudioShare(deps, {
                    saved: board as unknown as SavedConversation,
                    kind: 'canvas',
                    mode,
                });

                assert.ok(answer instanceof Response);
                assert.equal(answer.status, 400);

                const { code, retryable } = await answer.json();

                assert.deepEqual([code, retryable], ['canvas_empty', false]);
            }

            const text = await buildStudioShare(deps, {
                saved: { ...off, textCards: [note] } as unknown as SavedConversation,
                kind: 'canvas',
                mode,
            });

            assert.ok(!(text instanceof Response), `a text card alone, ${mode}`);
        }

        const chat = await buildStudioShare(deps, {
            saved: { ...off, widgets: [], messages: [{ role: 'user', text: 'Aid' }] },
            kind: 'conversation',
            mode: 'snapshot',
        });

        assert.ok(!(chat instanceof Response));
    }
});

test('an order that is no list, or holds a member that is none, is ignored', async () => {
    for (const name of FLAGS) process.env[name] = 'true';

    for (const order of [{}, [1], [[null]]]) {
        const share = await buildStudioShare(deps, {
            saved: { ...saved, theme: undefined, order } as unknown as SavedConversation,
            kind: 'canvas',
            cardId: undefined,
            mode: 'snapshot',
        });

        assert.ok(!(share instanceof Response));
        assert.equal(share.cards.length, 1);
    }
});

test('a refused card is named under its owner’s title, with whether it is off the canvas or a copy', async () => {
    const refusal = async (
        kind: 'conversation' | 'canvas',
        cause: 'unavailable' | 'changed',
        board: Partial<SavedConversation> = {},
    ) => {
        const answer = studioShareRefusal(
            {
                saved: { ...saved, titles: { c1: 'My title' }, ...board },
                kind,
                cardId: undefined,
                mode: 'snapshot',
            },
            new CardsRefusedError([{ cause, id: 'c1' }]),
        );
        const { code, cards, retryable } = await answer.json();

        assert.deepEqual([answer.status, code, retryable], [422, 'share_cards_refused', false]);

        return cards;
    };
    const card = { cause: 'unavailable', id: 'c1', title: 'My title' };

    assert.deepEqual(await refusal('conversation', 'unavailable'), [card]);
    assert.deepEqual(await refusal('conversation', 'unavailable', { removedIds: ['c1'] }), [
        { ...card, offCanvas: true },
    ]);
    assert.deepEqual(await refusal('canvas', 'changed'), [{ ...card, cause: 'changed' }]);
    assert.deepEqual(await refusal('canvas', 'changed', { localIds: ['c1'] }), [
        { ...card, cause: 'copy_changed' },
    ]);
});
