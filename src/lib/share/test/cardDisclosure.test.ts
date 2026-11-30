import assert from 'node:assert/strict';
import test from 'node:test';

import type { CardFacts, Row } from '../cardFacts.ts';
import { cardDataSummary, cardDisclosureOf, type DisclosedCard } from '../cardDisclosure.ts';

const PIN = {
    card: { component_id: 'cmp_test', revision: 2 },
    frame: { spec_id: 'spec_1', content_version: 'v1' },
};
const ADDRESS = { shareId: 'Ab3dEf7h', cardId: 'c1', slot: 1, live: false, pin: PIN };
const SLOT = { address: ADDRESS, csv: { path: '/s/Ab3dEf7h/data.csv', query: { slot: '1' } } };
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
        'says its file holds more when the file covers more than its rows',
        card({ facts: facts({ rowsCoverFile: false }) }),
        { fileNote: true },
    ],
    [
        'with no slot shows its table with no link and no note',
        card({ slot: null, facts: facts({ rowsCoverFile: false }) }),
        { rows: [ROW], address: null, csvHref: null, fileNote: false },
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
                Object.keys(expected).map((key) => [
                    key,
                    key === 'fileNote' ? shown.fileNote !== null : shown[key as keyof typeof shown],
                ]),
            ),
            expected,
        );
    });
}

// Each row: what the heading names, the heading, the window and the summary.
for (const [label, heading, window, expected] of [
    [
        'the same years as a span',
        'Aid to Kenya, 2015 to 2024',
        { start: '2015', end: '2024' },
        'Aid to Kenya, 2015 to 2024',
    ],
    [
        'the same years with a dash',
        'Aid to Kenya (2015–2024)',
        { start: '2015', end: '2024' },
        'Aid to Kenya (2015–2024)',
    ],
    [
        'the single year of a one-year window',
        'Aid to Kenya in 2024',
        { start: '2024', end: '2024' },
        'Aid to Kenya in 2024',
    ],
    [
        'other years',
        'Aid to Kenya, 2010 to 2024',
        { start: '2015', end: '2024' },
        'Aid to Kenya, 2010 to 2024 (2015–2024)',
    ],
    [
        'a span holding the one year of the window',
        'Aid to Kenya, 2010 to 2024',
        { start: '2024', end: '2024' },
        'Aid to Kenya, 2010 to 2024 (2024)',
    ],
    [
        'a fiscal year starting on the year of the window',
        'Aid to Kenya, 2024-25',
        { start: '2024', end: '2024' },
        'Aid to Kenya, 2024-25 (2024)',
    ],
    [
        'the same years with an em dash',
        'Aid to Kenya, 2015—2024',
        { start: '2015', end: '2024' },
        'Aid to Kenya, 2015—2024',
    ],
    [
        'the same years in another case',
        'Aid to Kenya, 2015 To 2024',
        { start: '2015', end: '2024' },
        'Aid to Kenya, 2015 To 2024',
    ],
    [
        'the same years between two ends',
        'Aid to Kenya between 2015 and 2024',
        { start: '2015', end: '2024' },
        'Aid to Kenya between 2015 and 2024',
    ],
    [
        'a span between two ends holding the one year of the window',
        'Aid to Kenya between 2015 and 2024',
        { start: '2024', end: '2024' },
        'Aid to Kenya between 2015 and 2024 (2024)',
    ],
    [
        'the year of its price base',
        'Aid to Kenya in constant 2024 prices',
        { start: '2024', end: '2024' },
        'Aid to Kenya in constant 2024 prices (2024)',
    ],
    [
        'the decade starting on the year of the window',
        'Aid to Kenya in the 2010s',
        { start: '2010', end: '2010' },
        'Aid to Kenya in the 2010s (2010)',
    ],
    [
        'a span ending in a fiscal year',
        'Aid to Kenya, 2015 to 2024-25',
        { start: '2015', end: '2024' },
        'Aid to Kenya, 2015 to 2024-25 (2015–2024)',
    ],
    [
        'a spaced fiscal year starting on the year of the window',
        'Aid to Kenya, FY 2015 - 16',
        { start: '2015', end: '2015' },
        'Aid to Kenya, FY 2015 - 16 (2015)',
    ],
    [
        'a bare year standing as the period',
        'Grants in 2015',
        { start: '2015', end: '2015' },
        'Grants in 2015',
    ],
    [
        'a comma before the period year',
        'Grants, 2015',
        { start: '2015', end: '2015' },
        'Grants, 2015',
    ],
    ['a leading year as the period', '2015 grants', { start: '2015', end: '2015' }, '2015 grants'],
    ['a since boundary', 'Aid since 2015', { start: '2015', end: '2015' }, 'Aid since 2015 (2015)'],
    [
        'a before boundary',
        'Aid before 2015',
        { start: '2015', end: '2015' },
        'Aid before 2015 (2015)',
    ],
    [
        'an FY prefix without a space',
        'Aid in FY2015',
        { start: '2015', end: '2015' },
        'Aid in FY2015 (2015)',
    ],
    ['a from boundary', 'Aid from 2015', { start: '2015', end: '2015' }, 'Aid from 2015 (2015)'],
    ['a by boundary', 'Aid by 2015', { start: '2015', end: '2015' }, 'Aid by 2015 (2015)'],
    ['a pre- boundary', 'Aid, pre-2015', { start: '2015', end: '2015' }, 'Aid, pre-2015 (2015)'],
    [
        'a lower-case FY prefix',
        'Aid in fy2015',
        { start: '2015', end: '2015' },
        'Aid in fy2015 (2015)',
    ],
    [
        'a spaced FY prefix',
        'Aid in FY 2015',
        { start: '2015', end: '2015' },
        'Aid in FY 2015 (2015)',
    ],
    [
        'a span opened by from',
        'Aid from 2015 to 2024',
        { start: '2015', end: '2024' },
        'Aid from 2015 to 2024',
    ],
    [
        'a month after a since boundary',
        'Aid since January 2015',
        { start: '2015', end: '2015' },
        'Aid since January 2015 (2015)',
    ],
    [
        'a mid- prefix after a since boundary',
        'Aid since mid-2015',
        { start: '2015', end: '2015' },
        'Aid since mid-2015 (2015)',
    ],
    [
        'an onwards boundary',
        'Aid 2015 onwards',
        { start: '2015', end: '2015' },
        'Aid 2015 onwards (2015)',
    ],
    [
        'a leading year with an onwards boundary',
        '2015 onwards',
        { start: '2015', end: '2015' },
        '2015 onwards (2015)',
    ],
    [
        'a leading year with an and boundary',
        '2015 and after',
        { start: '2015', end: '2015' },
        '2015 and after (2015)',
    ],
    [
        'an up to boundary',
        'Aid up to 2015',
        { start: '2015', end: '2015' },
        'Aid up to 2015 (2015)',
    ],
    [
        'an end- prefix after an until boundary',
        'Aid until end-2015',
        { start: '2015', end: '2015' },
        'Aid until end-2015 (2015)',
    ],
    [
        'a financial year',
        'Aid, financial year 2015',
        { start: '2015', end: '2015' },
        'Aid, financial year 2015 (2015)',
    ],
    ['an FYE prefix', 'Aid in FYE 2015', { start: '2015', end: '2015' }, 'Aid in FYE 2015 (2015)'],
    [
        'a since boundary opening a span',
        'Aid since 2015 to 2024',
        { start: '2015', end: '2024' },
        'Aid since 2015 to 2024 (2015–2024)',
    ],
    [
        'a year in the middle of the heading',
        'Aid in 2015 to Kenya',
        { start: '2015', end: '2015' },
        'Aid in 2015 to Kenya (2015)',
    ],
    [
        'a for before the period year',
        'Grants for 2015',
        { start: '2015', end: '2015' },
        'Grants for 2015',
    ],
    ['a bracketed period year', 'Grants (2015)', { start: '2015', end: '2015' }, 'Grants (2015)'],
    [
        'a span after for',
        'Aid for 2015 to 2024',
        { start: '2015', end: '2024' },
        'Aid for 2015 to 2024',
    ],
    [
        'a bracketed span joined by to',
        'Aid (2015 to 2024)',
        { start: '2015', end: '2024' },
        'Aid (2015 to 2024)',
    ],
    [
        'a span through the last year',
        'Aid, 2015 through 2024',
        { start: '2015', end: '2024' },
        'Aid, 2015 through 2024',
    ],
    ['no years', 'Aid to Kenya', { start: '2015', end: '2024' }, 'Aid to Kenya (2015–2024)'],
    ['nothing, with no window', 'Aid to Kenya', null, 'Aid to Kenya'],
] as const) {
    test(`a card data summary under a heading naming ${label}`, () => {
        assert.equal(cardDataSummary(heading, window), expected);
    });
}
