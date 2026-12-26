import assert from 'node:assert/strict';
import test from 'node:test';

import type { LibraryArtifact } from '../artifact.ts';
import type { Component } from '../../components/client.ts';
import { type CardCitation, cardCitations, componentCards, type DrawnCards } from '../citation.ts';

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
        { id: 'c1', title: 'Debt service', citeTitle: null, citeRetrieved: null },
        { id: 'c3', title: 'Health spending', citeTitle: null, citeRetrieved: null },
        { id: 'c4', title: 'Reserves', citeTitle: null, citeRetrieved: null },
    ],
    withdrawn: ['c2'],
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
        {
            ...cards,
            // dfo-apis still serves the title a source's own citation was stored with.
            charts: cards.charts.map((chart) => {
                const place = cards.dataIds.indexOf(chart.id);
                const stored = cardCites.find(({ card }) => card === chart.id) ?? cardCites[place];

                return {
                    ...chart,
                    citeTitle: stored && 'text' in stored ? stored.title : null,
                };
            }),
        },
    );

const live = (label: string | null, text: string, dataset: string | null): CardCitation => ({
    label,
    short: `${text}. ${page}`,
    full: `${text}${dataset === null ? '' : `. "${dataset}"`} [dataset]. Retrieved 27 January 2027 from ${page}.`,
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
            cite([wdi, crs], { cards: { ...drawn, dataIds: ['c1', 'c2'] } }),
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
                live('Debt service', 'OECD CRS and World Bank', 'Debt service'),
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
                    short: `"Debt service". ${page}`,
                    full: `"Debt service". Retrieved 27 January 2027 from ${page}.`,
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
                    short: `"Health spending". ${page}`,
                    full: `"Health spending". Retrieved 27 January 2027 from ${page}.`,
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
            cite([wdi, crs], { cards: { dataIds: [], charts: [], withdrawn: [] } }),
            [live('Card 1', wdi.text, wdi.title), live('Card 2', crs.text, crs.title)],
        ],
        [
            'a live card, dated by the data it is served with now and not by the day stored at publish',
            cite([{ ...wdi, card: 'c1', retrieved: '2026-12-01' }], {
                cards: {
                    ...drawn,
                    charts: [{ ...drawn.charts[0]!, citeRetrieved: '2027-01-20' }],
                },
            }),
            [
                {
                    label: null,
                    short: `${wdi.text}. ${page}`,
                    full: `${wdi.text}. "${wdi.title}" [dataset]. Retrieved 27 January 2027 from ${page} (data as of 20 Jan 2027).`,
                },
            ],
        ],
        [
            'a live card that was not drawn, with no date for its data',
            cite([{ ...wdi, card: 'c1', retrieved: '2026-12-01' }], {
                cards: { dataIds: [], charts: [], withdrawn: [] },
            }),
            [live(null, wdi.text, wdi.title)],
        ],
        [
            "a snapshot, named with the day its card's data was read",
            cite([{ ...wdi, card: 'c1', retrieved: '2026-12-01' }], { mode: 'snapshot' }),
            [
                {
                    label: null,
                    short: `${wdi.text}. ${page}`,
                    full: `${wdi.text}. "${wdi.title}" [dataset]. Retrieved 27 January 2027 from ${page} (snapshot, data as of 1 Dec 2026).`,
                },
            ],
        ],
        [
            'a snapshot with no such day, named with the UTC day it was published',
            cite([{ ...wdi, card: 'c1' }], { mode: 'snapshot' }),
            [
                {
                    label: null,
                    short: `${wdi.text}. ${page}`,
                    full: `${wdi.text}. "${wdi.title}" [dataset]. Retrieved 27 January 2027 from ${page} (snapshot of 12 Dec 2026).`,
                },
            ],
        ],
    ];

    for (const [name, actual, expected] of rows) {
        assert.deepEqual(actual, expected, name);
    }
});

const TYPED = 'Ethiopia received 1913.2 million';

test('a citation loses its stored title when its card is withdrawn or served under another, and on no other answer', () => {
    const stored = { sources: ['OECD DAC2A'], title: TYPED };
    const from = `Retrieved 27 January 2027 from ${page}.`;
    const line = (
        cites: LibraryArtifact['cardCites'],
        cards: Partial<DrawnCards>,
        dataIds = ['c1'],
    ) =>
        cite(cites, { cards: { dataIds, charts: [], withdrawn: [], ...cards } }).map(
            ({ full }) => full,
        );
    const withdrawn = { withdrawn: ['c1'] };
    const untitled = `OECD DAC2A [dataset]. ${from}`;
    const kept = `OECD DAC2A. "${TYPED}" [dataset]. ${from}`;

    for (const card of [undefined, 'c1']) {
        const cites = [{ ...stored, ...(card && { card }) }];

        assert.deepEqual(line(cites, withdrawn), [untitled]);
        // The slot moved to corrected data, under dfo-apis' own title.
        assert.deepEqual(
            line(cites, {
                charts: [{ id: 'c1', title: 'Aid received', citeTitle: null, citeRetrieved: null }],
            }),
            [`OECD DAC2A. "Aid received" [dataset]. ${from}`],
        );
        // The card's read was late or failed, and so did the share's.
        assert.deepEqual(line(cites, {}), [kept]);
        assert.deepEqual(line(cites, {}, []), [kept]);
        // dfo-apis serves a stored card it withdrew as a note.
        assert.deepEqual(line(cites, {}, ['c2', 'c3']), [untitled]);
    }

    assert.deepEqual(line([{ sources: [], title: TYPED, card: 'c1' }], withdrawn), [
        `Development Finance Observatory (2026) [dataset]. ${from}`,
    ]);
    // A source's own citation names its dataset, which the card's withdrawal leaves.
    assert.deepEqual(line([{ ...wdi, card: 'c1' }], withdrawn), [
        `${wdi.text}. "${wdi.title}" [dataset]. ${from}`,
    ]);
});

test("a component page's citations take the titles its cards are served with", () => {
    const line = (title: string | null, more: Partial<Component> = {}) =>
        ({
            id: 'comp_x',
            kind: 'line',
            title,
            chart: null,
            problems: {},
            ...more,
        }) as unknown as Component;
    const pageOf = (items: Component['items'], withdrawn: string[] = []) =>
        ({
            id: 'comp_page',
            kind: 'page',
            items,
            problems: Object.fromEntries(
                withdrawn.map((id) => {
                    const place = items.indexOf(id);

                    return [place, { place, code: 'version_withdrawn', retryable: false }];
                }),
            ),
        }) as unknown as Component;
    const note = line('Notes', { kind: 'note' });
    const cites = [
        { sources: ['OECD'], title: TYPED, card: 'w1' },
        { sources: ['IMF'], title: 'Debt', card: 'w2' },
        { sources: ['WHO'], title: 'Health', card: 'w3' },
    ];
    const answered = (component: Component | null, stored = cites) => {
        const { charts, withdrawn } = componentCards(component, stored);

        return [charts.map(({ id, title }) => [id, title]), withdrawn];
    };
    const [debt, health] = [
        ['w2', 'Debt'],
        ['w3', 'Health'],
    ];

    // One card of three served under another title, whatever the page's order.
    const aid = ['w1', 'Aid received'];

    assert.deepEqual(answered(pageOf([line('Aid received'), note, line('Debt'), line('Health')])), [
        [aid, debt, health],
        [],
    ]);
    assert.deepEqual(answered(pageOf([line('Health'), line('Aid received'), line('Debt')])), [
        [aid, debt, health],
        [],
    ]);
    // One withdrawn, or served as an id for another cause.
    const rest = [line('Debt'), line('Health')];

    assert.deepEqual(answered(pageOf(['comp_a', ...rest], ['comp_a'])), [[debt, health], ['w1']]);
    assert.deepEqual(answered(pageOf(['comp_a', ...rest])), [[debt, health], []]);
    // Two left over on each side cannot be told apart, so neither takes a title.
    assert.deepEqual(
        answered(pageOf([line('Aid received'), 'comp_a', line('Health')], ['comp_a'])),
        [[health], ['w1', 'w2']],
    );
    assert.deepEqual(answered(pageOf(['comp_a', 'comp_b', line('Health')])), [[health], []]);
    // Items and citations differ in number, so the withdrawn one has no place.
    assert.deepEqual(answered(pageOf(['comp_a', line('Debt')], ['comp_a'])), [
        [debt],
        ['w1', 'w3'],
    ]);
    // A title dfo-apis leaves out is served as none.
    assert.deepEqual(answered(line(null), cites.slice(0, 1)), [[['w1', '']], []]);
    assert.deepEqual(answered(null), [[], []]);
});
