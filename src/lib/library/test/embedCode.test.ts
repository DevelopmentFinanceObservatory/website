import assert from 'node:assert/strict';
import test from 'node:test';

// Before chartData.ts, which loads next/cache.
import '../../test/nextCacheStub.ts';
import { DATASET_FRAME } from '../../studio/test/fixtures/component-read.ts';
import type { ArtifactKind, ArtifactMode } from '../artifact.ts';
import { chartDataOf } from '../chartData.ts';
import { embedSnippet } from '../../studio/embedSnippet.ts';
import { libraryEmbedText } from '../embedCode.ts';

const ORIGIN = 'https://developmentfinance.org';
const CARD = { component_id: 'cmp_test', revision: 2 };
const LEAD = 'Life expectancy in Kenya rose to 63.8 years in 2024.';

const artifact: {
    slug: string;
    shareId: string;
    kind: ArtifactKind;
    mode: ArtifactMode;
    title: string;
    description: string;
    sources: { name: string; url: string }[];
    cardCites: [];
} = {
    slug: 'life-expectancy-in-kenya',
    shareId: 'Ab3dEf7h',
    kind: 'chart',
    mode: 'snapshot',
    title: 'Life expectancy in Kenya',
    description: 'Life expectancy at birth.',
    sources: [{ name: 'World Development Indicators', url: '/data/sources/wdi' }],
    cardCites: [],
};

// A chart of `artifact`'s share, as the page draws it.
const chart = ({
    id = 'a',
    position = 1,
    sources = [{ name: 'World Development Indicators', url: null, licence: null }],
    rows = [{ series: 'Kenya', period: '2024', value: 63.8, unit: 'years' }],
}: {
    id?: string;
    position?: number;
    sources?: { name: string; url: string | null; licence: string | null }[];
    rows?: { series: string; period: string; value: number; unit: string }[];
} = {}) => ({
    id,
    position,
    slot: position,
    card: CARD,
    frame: DATASET_FRAME,
    held: {
        kind: 'chart' as const,
        id,
        chartType: 'line' as const,
        title: '',
        categories: [],
        series: [],
    },
    title: 'Life expectancy',
    measure: null,
    lead: LEAD,
    dataDate: null,
    dateModified: null,
    live: true,
    rows,
    seriesHeading: 'Country' as const,
    sources: sources.map((source) => ({ key: source.name, ...source })),
    computed: false,
    rowsCoverFile: true,
});

const FRAME = `<iframe src="${ORIGIN}/embed/Ab3dEf7h" width="100%" height="640" style="border:0" title="Life expectancy in Kenya"></iframe>`;
const PAGE = `${ORIGIN}/library/life-expectancy-in-kenya`;
const CSV = `${PAGE}/data.csv?${new URLSearchParams({
    component_id: CARD.component_id,
    revision: String(CARD.revision),
    ...DATASET_FRAME,
})}`.replaceAll('&', '&amp;');

const code = (
    shown: typeof artifact,
    charts: ReturnType<typeof chart>[],
    { complete = true }: { complete?: boolean } = {},
) =>
    embedSnippet({
        origin: ORIGIN,
        id: shown.shareId,
        title: shown.title,
        fallback: libraryEmbedText(
            shown,
            charts.map((each) =>
                chartDataOf(each, shown, ORIGIN, {
                    single: shown.kind !== 'canvas',
                    labelled: charts.length > 1,
                }),
            ),
            { complete },
        ),
    });

test("a snapshot chart's code carries its lead, source line, page and pinned CSV", () => {
    assert.equal(
        code(artifact, [chart()]),
        [
            FRAME,
            `<p>${LEAD}</p>`,
            '<p>Source: World Development Indicators.</p>',
            `<p><a href="${PAGE}">Data and sources</a> &middot; <a href="${CSV}">CSV</a></p>`,
        ].join('\n'),
    );
});

test("a live chart's code leaves out the lead and links to the latest data and file", () => {
    assert.equal(
        code({ ...artifact, mode: 'live' }, [chart()]),
        [
            FRAME,
            '<p>Source: World Development Indicators.</p>',
            `<p><a href="${PAGE}">Latest data</a> &middot; <a href="${PAGE}/data.csv">CSV</a></p>`,
        ].join('\n'),
    );
});

test('a page that read only some cards gives the page link alone', () => {
    for (const kind of ['chart', 'canvas'] as const) {
        assert.equal(
            code({ ...artifact, kind }, [chart()], { complete: false }),
            [FRAME, `<p><a href="${PAGE}">Data and sources</a></p>`].join('\n'),
        );
    }
});

test("a canvas's code names each source once, with any card's licence, and links to the page alone", () => {
    const wdi = { name: 'World Development Indicators', url: null, licence: null };
    const oecd = { name: 'OECD', url: null, licence: null };

    assert.equal(
        code({ ...artifact, kind: 'canvas' }, [
            chart({ id: 'a', sources: [wdi, oecd] }),
            chart({ id: 'b', position: 2, sources: [oecd, { ...wdi, licence: 'CC BY 4.0' }] }),
        ]),
        [
            FRAME,
            '<p>Sources: World Development Indicators (CC BY 4.0) and OECD.</p>',
            `<p><a href="${PAGE}">Data and sources</a></p>`,
        ].join('\n'),
    );
});

for (const [name, credits, line] of [
    [
        'one key under two names credits both, as the card face does',
        [
            { name: 'WDI', key: 'dc/base/WDI' },
            { name: 'World Development Indicators', key: 'dc/base/WDI' },
        ],
        'Sources: WDI and World Development Indicators.',
    ],
    [
        'one name under two keys keeps the first licence stated',
        [
            { name: 'WDI', key: 'old/WDI' },
            { name: 'WDI' },
            {
                name: 'WDI',
                key: 'dc/base/WDI',
                license: { '@type': 'CreativeWork', name: 'CC BY 4.0' },
            },
        ],
        'Source: WDI (CC BY 4.0).',
    ],
    [
        "a stored name with '/' for '|' matches the drawn name",
        [{ name: 'OECD | CRS', key: 'oecd' }, { name: 'OECD / CRS' }],
        'Source: OECD | CRS.',
    ],
    [
        "a drawn name wins over a stored credit's '/' for '|' that comes first",
        [
            { name: 'OECD / CRS', key: 'oecd', stored: true },
            { name: 'OECD | CRS', key: 'oecd' },
        ],
        'Source: OECD | CRS.',
    ],
    [
        'a stored name cut to the limit matches the drawn name',
        [{ name: `${'x'.repeat(299)} tail`, key: 'long' }, { name: 'x'.repeat(299) }],
        `Source: ${'x'.repeat(299)} tail.`,
    ],
] as const) {
    test(`a canvas's source line credits one source once: ${name}`, () => {
        assert.deepEqual(
            libraryEmbedText({ ...artifact, kind: 'canvas' }, [], {
                complete: true,
                credits: [...credits],
            }).lines,
            [line],
        );
    });
}

test('a card with no rows gets no CSV link', () => {
    assert.equal(
        code(artifact, [chart({ rows: [] })]),
        [
            FRAME,
            `<p>${LEAD}</p>`,
            '<p>Source: World Development Indicators.</p>',
            `<p><a href="${PAGE}">Data and sources</a></p>`,
        ].join('\n'),
    );
});
