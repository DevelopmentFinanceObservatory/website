import assert from 'node:assert/strict';
import test from 'node:test';

import type { CardFacts, Row } from '../cardFacts.ts';
import { cardDisclosureOf, type DisclosedCard } from '../cardDisclosure.ts';

const PIN = {
    card: { component_id: 'cmp_test', revision: 2 },
    frame: { spec_id: 'spec_1', content_version: 'v1' },
};
const ADDRESS = { shareId: 'Ab3dEf7h', cardId: 'c1', slot: 1, live: false, pin: PIN };
const SLOT = { address: ADDRESS, csv: { path: '/s/Ab3dEf7h/data.csv', query: { slot: '1' } } };
const PINNED = `/s/Ab3dEf7h/data.csv?slot=1&component_id=cmp_test&revision=2&spec_id=spec_1&content_version=v1`;
const ROW: Row = { series: 'Kenya', period: '2023', value: 1, unit: 'USD' };

const facts = (overrides: Partial<CardFacts> = {}): CardFacts => ({
    title: 'Health spending',
    measure: null,
    lead: null,
    sources: [{ key: 'wdi', name: 'WDI', url: null, licence: 'CC BY 4.0' }],
    computed: false,
    dataDate: null,
    rows: [ROW],
    seriesHeading: 'Country',
    rowsCoverFile: true,
    ...overrides,
});

const card = (overrides: Partial<DisclosedCard> = {}): DisclosedCard => ({
    id: 'c1',
    facts: facts(),
    fallbackTitle: 'Card 1',
    slot: SLOT,
    ...overrides,
});

// Each row: what a card is, the card, and the fields of its disclosure the
// row checks, or null when the card is left out.
for (const [label, input, expected] of [
    [
        'takes the title the share saved, and captions the table by it',
        card({ savedTitle: '  Saved  ' }),
        { title: 'Saved', measure: 'Saved' },
    ],
    [
        'falls back to its own title past a blank saved one',
        card({ savedTitle: '  ', facts: facts({ measure: ' per capita ' }) }),
        { title: 'Health spending', measure: 'per capita' },
    ],
    [
        'falls back to its fallback title when it has none',
        card({ facts: facts({ title: ' ' }) }),
        { title: 'Card 1', measure: 'Card 1' },
    ],
    [
        "credits its facts' sources with their keys and licences",
        card(),
        {
            sourceLine: 'Source: WDI (CC BY 4.0).',
            credits: [
                {
                    name: 'WDI',
                    key: 'wdi',
                    license: { '@type': 'CreativeWork', name: 'CC BY 4.0' },
                },
            ],
        },
    ],
    [
        'credits the sources it is given in place of its own, keyless ones without a key',
        card({ sources: [{ name: 'OECD' }] }),
        { sourceLine: 'Source: OECD.', credits: [{ name: 'OECD', license: undefined }] },
    ],
    [
        'credits DFO when computed with no source',
        card({ facts: facts({ sources: [], computed: true }) }),
        { sourceLine: 'Source: DFO calculation.', credits: [{ name: 'DFO calculation' }] },
    ],
    [
        'links its CSV pinned to the card and frame its slot served',
        card(),
        { address: ADDRESS, csvHref: PINNED, fileNote: null },
    ],
    [
        'says its file holds more when the file covers more than its rows',
        card({ facts: facts({ rowsCoverFile: false }) }),
        {
            csvHref: PINNED,
            fileNote: 'The file also holds the values for the periods the change compares.',
        },
    ],
    [
        'with no slot shows its table with no link and no note',
        card({ slot: null, facts: facts({ rowsCoverFile: false }) }),
        { rows: [ROW], address: null, csvHref: null, fileNote: null },
    ],
    [
        'with no rows shows its lead and source line alone',
        card({ facts: facts({ rows: [], lead: 'Lead.', rowsCoverFile: false }) }),
        {
            lead: 'Lead.',
            sourceLine: 'Source: WDI (CC BY 4.0).',
            rows: [],
            totalRows: 0,
            shownWindow: null,
            window: null,
            periodHeading: 'Year',
            address: null,
            csvHref: null,
            fileNote: null,
        },
    ],
    [
        'with no rows, lead or source is left out',
        card({ facts: facts({ rows: [], sources: [] }) }),
        null,
    ],
] as const) {
    test(`a disclosed card ${label}`, () => {
        const [shown] = cardDisclosureOf([input]);

        if (expected === null) {
            assert.equal(shown, undefined);

            return;
        }

        assert.ok(shown);
        assert.deepEqual(
            Object.fromEntries(
                Object.keys(expected).map((key) => [key, shown[key as keyof typeof shown]]),
            ),
            expected,
        );
    });
}

test('cards spend the row budget in their order, a card past it showing no rows', () => {
    const rows = (count: number): Row[] =>
        Array.from({ length: count }, (_, n) => ({ ...ROW, series: `Country ${n}` }));
    const shown = cardDisclosureOf(
        Array.from({ length: 8 }, (_, n) =>
            card({ id: `c${n}`, facts: facts({ rows: rows(250) }) }),
        ),
    );

    assert.deepEqual(
        shown.map(({ id, rows, totalRows }) => [id, rows.length, totalRows]),
        [
            ['c0', 250, 250],
            ['c1', 250, 250],
            ['c2', 250, 250],
            ['c3', 250, 250],
            ['c4', 250, 250],
            ['c5', 250, 250],
            ['c6', 0, 250],
            ['c7', 0, 250],
        ],
    );
    assert.equal(shown.at(-1)?.shownWindow, null);
});
