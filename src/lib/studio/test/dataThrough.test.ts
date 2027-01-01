import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import type { LibraryCardDates } from '../../../../db/schema.ts';
import type { CardInfo, TableWidget, TextWidget } from '../../chat/widgets.ts';
import {
    cardDataDates,
    dataThroughText,
    faceStaleLine,
    liveDataThrough,
    slotLineOf,
} from '../dataThrough.ts';
import type { SlotFreshness } from '../../share/servedCard.ts';
import { panelViewOf } from '../infoPanel.ts';
import { type LiveCanvas, type LiveCardState, liveNote } from '../liveCards.ts';

const info = (partial: Partial<CardInfo>): CardInfo => ({
    label: 'OECD CRS',
    sourceId: null,
    sourceName: null,
    sourceCount: 1,
    indicatorCount: 1,
    years: null,
    unit: null,
    licence: null,
    dataThrough: null,
    lastRefreshed: null,
    ...partial,
});

// A described card as dfo-apis serves it, whose latest period is 2024.
const described: unknown = JSON.parse(
    readFileSync(
        new URL('./fixtures/descriptions/description-card-revision.json', import.meta.url),
        'utf8',
    ),
).input;

test("a card's data runs through its provenance's period, else its description's", () => {
    assert.deepEqual(cardDataDates(info({ dataThrough: '2023', lastRefreshed: '2026-10-01' })), {
        dataThrough: '2023',
        lastRefreshed: '2026-10-01',
    });
    assert.deepEqual(cardDataDates(info({ dataThrough: '', description: described })), {
        dataThrough: '2024',
        lastRefreshed: null,
    });
    assert.deepEqual(cardDataDates(info({ description: { refused: true } })), {
        dataThrough: null,
        lastRefreshed: null,
    });
    assert.deepEqual(cardDataDates(undefined), { dataThrough: null, lastRefreshed: null });
});

test('the cards read as one period, or as the earliest and latest by the day each ends', () => {
    const cases: [(string | null)[], string | null][] = [
        [[], null],
        [[null, null], null],
        // A card with no period could be older or newer than the rest.
        [['2024', null, '2024'], null],
        [['2024', '2024'], '2024'],
        [['2024', '2022', '2023'], '2022–2024'],
        [['2018/2022', '2024-Q3'], '2022–2024-Q3'],
        // A year runs to December, after its months, quarters and halves.
        [['2024', '2024-06', '2024-Q1'], '2024-Q1–2024'],
        [['2024-H1', '2024-05-31', '2023-12'], '2023-12–2024-H1'],
    ];

    for (const [periods, expected] of cases) {
        assert.equal(dataThroughText(periods), expected, JSON.stringify(periods));
    }
});

test("a Library snapshot's Data through fact names a period only when every data card names one", () => {
    const dates = (...periods: (string | null)[]): LibraryCardDates[] =>
        periods.map((dataThrough) => ({ dataThrough, lastRefreshed: null }));
    const cases: [string, LibraryCardDates[], string | null][] = [
        ['one card names none', dates('2024', null), null],
        ['all known and equal', dates('2024', '2024'), '2024'],
        ['known and different', dates('2024', '2022'), '2022–2024'],
    ];

    // As LibraryArtifact reads a snapshot's cardDates.
    for (const [name, cardDates, expected] of cases) {
        assert.equal(dataThroughText(cardDates.map((date) => date.dataThrough)), expected, name);
    }
});

// A data card through `period` (null: none named) and a text card.
const card = (id: string, period: string | null): TableWidget => ({
    kind: 'table',
    id,
    title: '',
    columns: [],
    rows: [],
    info: info({ dataThrough: period }),
});
const text: TextWidget = { kind: 'text', id: 'n1', title: 'Mine', body: 'Words' };

// A live render names the frame it drew on.
const LIVE_FRAME = {
    rendering: 'live',
    frame: { id: `spec_${'a'.repeat(32)}`, content_version: `cv_${'a'.repeat(32)}` },
};
const READY: Extract<LiveCardState, { outcome: 'current' | 'redrawn' }> = {
    status: 'ready',
    outcome: 'current',
    card: {
        component_id: 'cmp_a',
        revision: 1,
        payload: {},
        fact_summary: { series: [], series_cut: 0, window: null, unit: null },
    },
    frame: null,
    freshness: null,
};
const LOADING: LiveCardState = { status: 'loading' };
const FAILED: LiveCardState = { status: 'error', code: 'backend_timeout' };

test('a live canvas names a period only once every data card has filled and names one', () => {
    const cases: [string, [string | null, LiveCardState | undefined][], string | null][] = [
        [
            'all match',
            [
                ['2024', READY],
                ['2024', READY],
            ],
            '2024',
        ],
        [
            'differ',
            [
                ['2022', READY],
                ['2024', READY],
            ],
            '2022–2024',
        ],
        [
            'one loading',
            [
                ['2024', READY],
                ['2024', LOADING],
            ],
            null,
        ],
        [
            'one unknown',
            [
                ['2024', READY],
                [null, READY],
            ],
            null,
        ],
        [
            'one failed',
            [
                ['2024', READY],
                ['2024', FAILED],
            ],
            null,
        ],
        [
            'one the owner added, with no live state',
            [
                ['2022', READY],
                ['2024', undefined],
            ],
            '2022–2024',
        ],
    ];

    for (const [name, cards, expected] of cases) {
        const widgets = [text, ...cards.map(([period], index) => card(`c${index}`, period))];
        const live: LiveCanvas = {
            shareId: 'Ab3dEf7h',
            snapshot: false,
            createdAt: undefined,
            served: {},
            states: Object.fromEntries(
                cards.flatMap(([, state], index) => (state ? [[`c${index}`, state]] : [])),
            ),
            retry: () => {},
        };

        assert.equal(liveDataThrough(widgets, live), expected, name);
    }
});

test("More Info says of a card's data what its slot does, in the words of the page's note", () => {
    const LIVE_LINE = 'Drawn live from the latest data';
    const older = 'Data through 2022 · may not be the latest';
    const live = structuredClone(described) as { freshness: { latest_period: string } };

    // A span runs through its last point, in the line and in the row.
    live.freshness.latest_period = '2018/2022';

    for (const [name, cardInfo, lines] of [
        ['a described card', info({ description: { ...live, ...LIVE_FRAME } }), [older, LIVE_LINE]],
        ['a card with no description', info({ dataThrough: '2018/2022' }), [older, null]],
    ] as const) {
        const widget: TableWidget = { ...card('c1', null), info: cardInfo };
        const on = (freshness: SlotFreshness | null): LiveCanvas => ({
            shareId: 'Ab3dEf7h',
            snapshot: false,
            createdAt: undefined,
            served: {},
            states: { c1: { ...READY, freshness } },
            retry: () => {},
        });
        const viewOn = (canvas: LiveCanvas | undefined) =>
            panelViewOf(cardInfo, {
                retrievedOn: '2026-10-12',
                slotLine: slotLineOf(widget, canvas),
            });
        const stale = viewOn(on('stale'));
        const rows =
            stale.kind === 'described'
                ? stale.recency
                : stale.blocks.flatMap((block) => block.rows);

        assert.equal(
            stale.live,
            liveNote(on('stale'), liveDataThrough([widget], on('stale'))),
            name,
        );
        assert.deepEqual([stale.live, viewOn(on('current')).live], lines, name);
        assert.equal(rows.find(({ label }) => label === 'Data through')?.value, '2022', name);

        assert.equal(
            viewOn(on({ ended: '2027-03-03T09:00:00Z' })).live,
            'Data through 2022 · no longer updates · last checked 3 Mar 2027',
            name,
        );

        // Newer data is building, or the page does not know the slot's freshness.
        for (const canvas of [on('pending'), on(null), undefined]) {
            assert.equal(viewOn(canvas).live, null, name);
        }
    }
});

test('a stale card says so on its face, unless the canvas says it of every card', () => {
    const widgets = ['a', 'b'].map((id): TableWidget => ({
        kind: 'table',
        id,
        title: id,
        columns: [],
        rows: [],
        info: info({ dataThrough: '2023' }),
    }));
    const faces = (...freshness: SlotFreshness[]) => {
        const live = {
            shareId: 'Ab3dEf7h',
            snapshot: false,
            createdAt: undefined,
            served: {},
            states: Object.fromEntries(
                freshness.map((each, index) => [widgets[index].id, { ...READY, freshness: each }]),
            ),
            retry: () => {},
        };

        return widgets.map((widget) => faceStaleLine(widget, live) ?? null);
    };

    assert.deepEqual(faces('stale', 'current'), [
        'Data through 2023 · may not be the latest',
        null,
    ]);
    assert.deepEqual(faces('stale', 'stale'), [null, null]);
    assert.deepEqual(faces('current', 'current'), [null, null]);

    const [march, april] = [{ ended: '2027-03-03T09:00:00Z' }, { ended: '2027-04-05T09:00:00Z' }];
    const lines = ['3 Mar 2027', '5 Apr 2027'].map(
        (day) => `Data through 2023 · no longer updates · last checked ${day}`,
    );

    assert.deepEqual(faces(march, 'current'), [lines[0], null]);
    assert.deepEqual(faces(march, 'stale'), [lines[0], null]);
    assert.deepEqual(faces(march, march), [null, null]);
    assert.deepEqual(faces(march, april), lines);
});
