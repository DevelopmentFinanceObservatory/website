import assert from 'node:assert/strict';
import test from 'node:test';

import type { LibraryArtifact } from '../artifact.ts';
import { type CardCitation, cardCitations, type DrawnCards } from '../citation.ts';

const page = 'https://developmentfinance.org/library/ghana-debt';
const accessed = new Date('2027-01-27T09:00:00Z');
const wdi = { text: 'World Bank (2026)', title: 'World Development Indicators' };
const crs = { text: 'OECD (2026)', title: 'Creditor Reporting System' };
const ids = { text: 'World Bank (2025)', title: 'International Debt Statistics' };
const twoSources = [
    { name: 'OECD CRS', url: null },
    { name: 'World Bank', url: null },
];
// The share shows four data cards, of which the page drew all but `c2`.
const drawn: DrawnCards = {
    dataIds: ['c1', 'c2', 'c3', 'c4'],
    charts: [
        { id: 'c1', title: 'Debt service' },
        { id: 'c3', title: 'Health spending' },
        { id: 'c4', title: 'Reserves' },
    ],
};

const cite = (
    cardCites: LibraryArtifact['cardCites'],
    {
        mode = 'live',
        cards = drawn,
        sources = [],
    }: {
        mode?: LibraryArtifact['mode'];
        cards?: DrawnCards;
        sources?: LibraryArtifact['sources'];
    } = {},
) =>
    cardCitations(
        {
            title: 'Ghana debt service',
            mode,
            publishedAt: '2026-12-12T23:30:00.000Z',
            sources,
            cardCites,
        },
        page,
        accessed,
        cards,
    );

const live = (label: string | null, text: string, dataset: string): CardCitation => ({
    label,
    short: `${text}. ${page}`,
    full: `${text}. "${dataset}" [dataset]. Retrieved 27 January 2027 from ${page}.`,
});

test('each citation gives the Short and Reference list forms, in page order, under its cards', () => {
    const rows: [string, CardCitation[], CardCitation[]][] = [
        [
            'a single card, unlabelled',
            cite([{ ...wdi, card: 'c1' }]),
            [live(null, wdi.text, wdi.title)],
        ],
        [
            'a canvas of two cards',
            cite([
                { ...crs, card: 'c1' },
                { ...wdi, card: 'c3' },
            ]),
            [
                live('Debt service', crs.text, crs.title),
                live('Health spending', wdi.text, wdi.title),
            ],
        ],
        [
            'a canvas where one card failed to draw',
            cite([
                { ...wdi, card: 'c1' },
                { ...crs, card: 'c2' },
            ]),
            [live('Debt service', wdi.text, wdi.title), live('Card 2', crs.text, crs.title)],
        ],
        [
            "a keyed cite labelled by its card's id, not its place",
            cite([
                { ...wdi, card: 'c3' },
                { ...crs, card: 'c1' },
            ]),
            [
                live('Health spending', wdi.text, wdi.title),
                live('Debt service', crs.text, crs.title),
            ],
        ],
        [
            'a row stored before citations named their cards, matched by place',
            cite([wdi, crs]),
            [live('Debt service', wdi.text, wdi.title), live('Card 2', crs.text, crs.title)],
        ],
        [
            'cards that cite alike share one citation at the first one’s place',
            cite([
                { ...wdi, card: 'c1' },
                { ...crs, card: 'c2' },
                { ...wdi, card: 'c3' },
                { ...wdi, card: 'c4' },
            ]),
            [
                live('Debt service, Health spending, and Reserves', wdi.text, wdi.title),
                live('Card 2', crs.text, crs.title),
            ],
        ],
        [
            'cards that all cite alike give one citation, unlabelled',
            cite([
                { ...ids, card: 'c1' },
                { ...ids, card: 'c3' },
            ]),
            [live(null, ids.text, ids.title)],
        ],
        [
            "a card without its source's citation cites its own sources",
            cite([
                { sources: ['OECD CRS', 'World Bank'], title: 'Health ODA to Ghana', card: 'c1' },
                { ...wdi, card: 'c3' },
            ]),
            [
                live('Debt service', 'OECD CRS and World Bank', 'Health ODA to Ghana'),
                live('Health spending', wdi.text, wdi.title),
            ],
        ],
        [
            'a card with no citation and no sources is its title alone, whatever the artifact lists',
            cite(
                [
                    { sources: [], title: 'Notes', card: 'c1' },
                    { ...wdi, card: 'c3' },
                ],
                { sources: twoSources },
            ),
            [
                {
                    label: 'Debt service',
                    short: `"Notes". ${page}`,
                    full: `"Notes". Retrieved 27 January 2027 from ${page}.`,
                },
                live('Health spending', wdi.text, wdi.title),
            ],
        ],
        [
            'a calculated card beside a sourced sibling is not credited to the sibling’s publisher',
            cite(
                [
                    { ...crs, card: 'c1' },
                    { sources: [], title: 'Debt per head', card: 'c3' },
                ],
                { sources: [{ name: 'OECD', url: null }] },
            ),
            [
                live('Debt service', crs.text, crs.title),
                {
                    label: 'Health spending',
                    short: `"Debt per head". ${page}`,
                    full: `"Debt per head". Retrieved 27 January 2027 from ${page}.`,
                },
            ],
        ],
        [
            "a row holding no card's citation cites the artifact's sources",
            cite([], { sources: twoSources }),
            [live(null, 'OECD CRS and World Bank', 'Ghana debt service')],
        ],
        [
            "a row holding no card's citation in an artifact with no sources cites the Observatory",
            cite([]),
            [live(null, 'Development Finance Observatory (2026)', 'Ghana debt service')],
        ],
        [
            'a share whose read failed, so no card is drawn',
            cite([wdi, crs], { cards: { dataIds: [], charts: [] } }),
            [live('Card 1', wdi.text, wdi.title), live('Card 2', crs.text, crs.title)],
        ],
        [
            'a snapshot, named with the UTC day it was published',
            cite([{ ...wdi, card: 'c1' }], { mode: 'snapshot' }),
            [
                {
                    label: null,
                    short: `${wdi.text}. ${page}`,
                    full: `${wdi.text}. "${wdi.title}" [dataset]. Retrieved 27 January 2027 from ${page} (snapshot, data as of 12 Dec 2026).`,
                },
            ],
        ],
    ];

    for (const [name, actual, expected] of rows) {
        assert.deepEqual(actual, expected, name);
    }
});
