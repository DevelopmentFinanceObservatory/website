import assert from 'node:assert/strict';
import test from 'node:test';

import { embedPageFallback } from '../../studio/embedSnippet.ts';
import { type EmbedTextCard, embedTextOf } from '../embedText.ts';
import type { EmbedCredit } from '../storedCredits.ts';

const LEAD = 'Life expectancy in Kenya rose to 63.8 years in 2024.';
const LINE = 'Source: World Development Indicators.';
const LIBRARY = 'https://developmentfinance.org/library/life-expectancy-in-kenya';
const PAGE = '/library/life-expectancy-in-kenya';
const CSV = `${PAGE}/data.csv?component_id=cmp_test&revision=2`;
const WDI = { name: 'World Development Indicators' };
const OECD = { name: 'OECD' };
const CC_BY = { '@type': 'CreativeWork', name: 'CC BY 4.0' } as const;

const card = (overrides: Partial<EmbedTextCard> = {}): EmbedTextCard => ({
    lead: LEAD,
    sourceLine: LINE,
    credits: [WDI],
    csvHref: CSV,
    ...overrides,
});

// A canvas card that credits `credits`.
const crediting = (...credits: EmbedCredit[]): EmbedTextCard =>
    card({ credits, lead: null, sourceLine: null, csvHref: null });

const SNAPSHOT_PAGE = { label: 'Data and sources', href: PAGE };
const LIVE_PAGE = { label: 'Latest data', href: PAGE };

for (const [name, cards, given, expected] of [
    [
        "a snapshot card share's text carries its lead, source line, page and CSV",
        [card()],
        { kind: 'card', mode: 'snapshot' },
        { lines: [LEAD, LINE], links: [SNAPSHOT_PAGE, { label: 'CSV', href: CSV }] },
    ],
    [
        "a live card share's text leaves out the lead and links to the latest data",
        [card()],
        { kind: 'card', mode: 'live' },
        { lines: [LINE], links: [LIVE_PAGE, { label: 'CSV', href: CSV }] },
    ],
    [
        'a card with no CSV link gets the page link alone',
        [card({ csvHref: null })],
        { kind: 'card', mode: 'snapshot' },
        { lines: [LEAD, LINE], links: [SNAPSHOT_PAGE] },
    ],
    [
        'a card share whose card discloses nothing gets the page link alone',
        [],
        { kind: 'card', mode: 'snapshot' },
        { lines: [], links: [SNAPSHOT_PAGE] },
    ],
    [
        'an unread card share gets the page link alone',
        [],
        { kind: 'card', mode: 'snapshot', complete: false },
        { lines: [], links: [SNAPSHOT_PAGE] },
    ],
    [
        "an unread card share keeps its card's CSV link beside the page link",
        [card({ lead: null, sourceLine: null, credits: [] })],
        { kind: 'card', mode: 'live', complete: false },
        { lines: [], links: [LIVE_PAGE, { label: 'CSV', href: CSV }] },
    ],
    [
        'an unread canvas gets the page link alone, whatever its read cards credit',
        [crediting(WDI)],
        { kind: 'canvas', mode: 'live', complete: false },
        { lines: [], links: [LIVE_PAGE] },
    ],
    [
        "a canvas names each source once, with any card's licence, and links to the page alone",
        [crediting(WDI, OECD), crediting(OECD, { ...WDI, license: CC_BY })],
        { kind: 'canvas', mode: 'snapshot' },
        {
            lines: ['Sources: World Development Indicators (CC BY 4.0) and OECD.'],
            links: [SNAPSHOT_PAGE],
        },
    ],
    [
        'a conversation crediting no source gets the page link alone',
        [crediting()],
        { kind: 'conversation', mode: 'snapshot' },
        { lines: [], links: [SNAPSHOT_PAGE] },
    ],
    [
        'one key under two names credits both, as the card face does',
        [
            crediting(
                { name: 'WDI', key: 'dc/base/WDI' },
                { name: 'World Development Indicators', key: 'dc/base/WDI' },
            ),
        ],
        { kind: 'canvas', mode: 'snapshot' },
        { lines: ['Sources: WDI and World Development Indicators.'], links: [SNAPSHOT_PAGE] },
    ],
    [
        'one name under two keys keeps the first licence stated',
        [
            crediting(
                { name: 'WDI', key: 'old/WDI' },
                { name: 'WDI' },
                { name: 'WDI', key: 'dc/base/WDI', license: CC_BY },
            ),
        ],
        { kind: 'canvas', mode: 'snapshot' },
        { lines: ['Source: WDI (CC BY 4.0).'], links: [SNAPSHOT_PAGE] },
    ],
    [
        "a stored name with '/' for '|' matches the drawn name",
        [crediting({ name: 'OECD | CRS', key: 'oecd' }, { name: 'OECD / CRS' })],
        { kind: 'canvas', mode: 'snapshot' },
        { lines: ['Source: OECD | CRS.'], links: [SNAPSHOT_PAGE] },
    ],
    [
        "a drawn name wins over a stored credit's '/' for '|' that comes first",
        [
            crediting(
                { name: 'OECD / CRS', key: 'oecd', stored: true },
                { name: 'OECD | CRS', key: 'oecd' },
            ),
        ],
        { kind: 'canvas', mode: 'snapshot' },
        { lines: ['Source: OECD | CRS.'], links: [SNAPSHOT_PAGE] },
    ],
    [
        'a stored name cut to the limit matches the drawn name',
        [crediting({ name: `${'x'.repeat(299)} tail`, key: 'long' }, { name: 'x'.repeat(299) })],
        { kind: 'canvas', mode: 'snapshot' },
        { lines: [`Source: ${'x'.repeat(299)} tail.`], links: [SNAPSHOT_PAGE] },
    ],
] as const) {
    test(name, () => {
        const { complete = true, ...rest } = given as typeof given & { complete?: boolean };

        assert.deepEqual(embedTextOf(cards, { ...rest, citeAs: LIBRARY, complete }), {
            ...expected,
            complete,
        });
    });
}

test("the page-link floor the embed code shows until the route answers is an unread share's text", () => {
    for (const kind of ['card', 'canvas', 'conversation'] as const) {
        for (const mode of ['snapshot', 'live'] as const) {
            assert.deepEqual(
                embedPageFallback(mode, PAGE),
                embedTextOf([], { kind, mode, citeAs: LIBRARY, complete: false }),
            );
        }
    }
});
