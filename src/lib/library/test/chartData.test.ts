import assert from 'node:assert/strict';
import test, { beforeEach } from 'node:test';

// Before chartData.ts, which loads next/cache.
import { nextCache } from '../../test/nextCacheStub.ts';
import { problemReply, storeFetches } from '../../test/contractBodies.ts';
import { etagReply } from '../../test/etagReply.ts';
import {
    ownerShareWrite,
    readShareRecord,
    SharesError,
    type SharesBackend,
} from '../../chat/apisShares.ts';
import type { ShareTokenDb } from '../../chat/shareTokens.ts';
import { DATASET_FRAME, MOVED_FRAME, slotRead } from '../../studio/test/fixtures/component-read.ts';
import describedChart from '../../studio/test/fixtures/descriptions/envelope-line-chart-described.json' with { type: 'json' };
import computedCredited from '../../studio/test/fixtures/descriptions/description-computed-quotient-credited.json' with { type: 'json' };
import computedOlder from '../../studio/test/fixtures/descriptions/description-computed-quotient.json' with { type: 'json' };
import { recentRows, withRowBudget } from '../../share/cardFacts.ts';
import { cachedSlotCheck } from '../../share/cachedReads.ts';
import { SHARE_CARDS_MAX_AGE_MS } from '../../share/readBudgets.ts';
import { sharedCardAddress } from '../../studio/cardDownload.ts';
import { embedPinsOf, embedPinsOfQuery, hostEmbedPath } from '../../studio/embedHost.ts';
import { cardsToFill, embedCardsOf } from '../../studio/liveCards.ts';
import { readEmbedView } from '../../studio/slotCards.ts';
import { shareCacheTag } from '../../share/cardLoad.ts';
import { libraryChartsOf, libraryCsvResponse, libraryPageData } from '../chartData.ts';
import { contractExempt } from '../../test/contractReplies.ts';

// The charts `libraryPageData` reads for a page that cites nothing.
const pageCharts = async (
    backend: Parameters<typeof libraryPageData>[0],
    page: Parameters<typeof libraryPageData>[1],
    origin: string,
    options?: Parameters<typeof libraryPageData>[4],
) => (await libraryPageData(backend, page, origin, null, options)).charts;

const artifact = {
    slug: 'health-expenditure',
    shareId: 'Ab3dEf7h',
    title: 'Health expenditure per capita',
    description: 'Health expenditure per person across three countries.',
    sources: [{ name: 'World Development Indicators', url: '/data/sources/wdi' }],
    kind: 'canvas' as const,
    cardCites: [],
    cardDates: [],
};
const ORIGIN = 'https://developmentfinance.org';
const CSV = '/library/health-expenditure/data.csv';
type Frame = { spec_id: string; content_version: string };

// The card every slot of the test shares holds.
const CARD = { component_id: 'cmp_test0000', revision: 2 };

// The page's CSV link, pinned to the card and frame its rows are drawn on.
const pinned = (frame: Frame, query: Record<string, string> = {}) =>
    `${CSV}?${new URLSearchParams({ ...query, component_id: CARD.component_id, revision: String(CARD.revision), ...frame })}`;

// The CSV route's answer to `href`, a link of the page.
const csvOf = (shares: SharesBackend, href: string, { open = true }: { open?: boolean } = {}) =>
    libraryCsvResponse(shares, artifact, new URL(href, ORIGIN).searchParams, {
        open,
        citeAs: `${ORIGIN}/library/${artifact.slug}`,
    });
const countries = [
    { ref: 'country/KEN', label: 'Kenya', value: 91.127 },
    { ref: 'country/LBR', label: 'Liberia', value: 0 },
    { ref: 'country/NER', label: 'Niger', value: 649.3679 },
];

const barChart = (period: string) => ({
    ...describedChart.component,
    type: 'bar_chart',
    category_axis: { mode: 'entity', category_dimension: 'country', period },
    series: countries.map(({ label, value }) => ({
        label,
        unit: 'USD',
        points: [
            { period, value },
            { period: '2022', value: 99 },
        ],
    })),
});

// The same values as a Studio table: one row per country, in its columns.
const countryTable = (period: string) => ({
    type: 'table',
    title: describedChart.component.title,
    columns: [
        { key: 'country', label: 'Country' },
        { key: 'period', label: 'Year' },
        { key: 'value', label: 'Value' },
    ],
    rows: countries.map(({ label, value }) => ({
        series_id: 's_health',
        dimensions: { country: label },
        period,
        unit: 'USD',
        value,
    })),
});

const slotBody = (
    period: string,
    licence: string,
    component: Record<string, unknown> = barChart(period),
    frame: Frame | null = DATASET_FRAME,
) => {
    const body = slotRead('cmp_test0000', 2, DATASET_FRAME, frame);

    return {
        ...body,
        resolved_payload: {
            ...body.resolved_payload,
            component,
            description: {
                ...describedChart.description,
                about: {
                    measure: { label: 'current health expenditure per capita', definition: null },
                    drawn: {
                        dimensions: [
                            {
                                property: { ref: 'observationAbout', label: 'country' },
                                count: 3,
                                of: 3,
                                values: countries,
                            },
                        ],
                    },
                },
                sources: [
                    {
                        ref: 'provenance/WorldDevelopmentIndicators',
                        label: 'World Development Indicators',
                        licence,
                    },
                ],
            },
        },
    };
};

type Card = { kind: 'chart' | 'table' | 'key_number'; view?: string };

type Shape = {
    kind: 'card' | 'canvas';
    slots: number[];
    widgets: Record<string, unknown>[];
    extra?: Record<string, unknown>;
    // The frame the record names for each slot's card.
    frame?: Frame;
};

// The frame a slot route's query names, or null.
const frameOfQuery = (query: URLSearchParams): Frame | null => {
    const specId = query.get('spec_id');
    const contentVersion = query.get('content_version');

    return specId && contentVersion ? { spec_id: specId, content_version: contentVersion } : null;
};

// What the slot data route exports: the slot and frame it was asked for.
const exported = (n: number, frame: Frame | null) =>
    new Response(
        `slot ${n} on ${frame ? `${frame.spec_id}@${frame.content_version}` : 'none'}\r\n`,
        {
            headers: { 'content-type': 'text/csv' },
        },
    );

// A share of `shape` whose slot `n` answers `slot(n, frame)`, `frame` the
// one a read names, and whose slot data route answers `file(n, frame)`.
const shareBackend = (
    mode: 'live' | 'snapshot',
    { kind, slots, widgets, extra = {}, frame = DATASET_FRAME }: Shape,
    slot: (n: number, frame: Frame | null) => Response | Promise<Response>,
    file: (n: number, frame: Frame | null) => Response = exported,
): SharesBackend => ({
    base: 'https://apis.example',
    nameCaller: () => {},
    ...storeFetches(async (input, init) => {
        const url = new URL(String(input));
        const path = url.pathname;

        if (path === '/internal/presentation/shares/Ab3dEf7h') {
            return Response.json({
                id: artifact.shareId,
                kind,
                mode,
                title: artifact.title,
                slots: slots.map((n) => ({
                    slot: n,
                    card: { ...CARD, frame },
                })),
                payload: { widgets, ...extra },
                created_at: '2026-11-28T00:00:00Z',
            });
        }

        const [, n, data] =
            /^\/internal\/presentation\/shares\/Ab3dEf7h\/slots\/(\d+)(\/data)?$/.exec(path) ?? [];

        assert.ok(n, path);

        if (data) {
            assert.deepEqual(
                [url.searchParams.get('format'), url.searchParams.get('bundle')],
                ['csv', 'false'],
            );

            return file(Number(n), frameOfQuery(url.searchParams));
        }

        return etagReply(init, await slot(Number(n), frameOfQuery(url.searchParams)));
    }),
});

// A card share whose one card reads slot 2.
const backend = (
    mode: 'live' | 'snapshot',
    slot: (frame: Frame | null) => Response | Promise<Response>,
    card: Card = { kind: 'chart' },
    file?: (n: number, frame: Frame | null) => Response,
): SharesBackend =>
    shareBackend(
        mode,
        {
            kind: 'card',
            slots: [2],
            widgets: [{ id: 'health', kind: card.kind, turn: 1, slot: 1 }],
            extra: card.view ? { views: { health: card.view } } : {},
        },
        (_n, frame) => slot(frame),
        file,
    );

beforeEach(nextCache.clear);

// Whether a cache key is a card load's (`cachedCardLoad`).
const isCardEntry = (key: string) => key.includes('-share-card,');

test('a pinned country chart publishes only its plotted year, exact values and its slot CSV', async () => {
    const licence = 'https://creativecommons.org/licenses/by/4.0/';
    const body = slotBody('2023', licence);

    body.resolved_payload.description.freshness = {
        ...body.resolved_payload.description.freshness,
        prepared: '2026-11-20',
    };

    const [data] = await pageCharts(
        backend('snapshot', () => Response.json(body)),
        artifact,
        ORIGIN,
    );

    assert.ok(data?.dataset);
    assert.deepEqual(
        data.rows,
        countries.map(({ label, value }) => ({
            series: label,
            period: '2023',
            value,
            unit: 'USD',
        })),
    );
    assert.deepEqual([data.seriesHeading, data.periodHeading], ['Country', 'Year']);
    assert.equal(data.dataset.temporalCoverage, '2023');
    assert.equal(data.dataset.variableMeasured, 'current health expenditure per capita');
    assert.deepEqual(data.dataset.isBasedOn, [
        {
            '@type': 'Dataset',
            name: 'World Development Indicators',
            url: `${ORIGIN}/data/sources/wdi`,
            license: licence,
        },
    ]);
    assert.equal(data.dataset.license, licence);
    assert.equal(data.csvHref, pinned(DATASET_FRAME));
    const observatory = {
        '@type': 'Organization',
        name: 'Development Finance Observatory',
        url: 'https://developmentfinance.org',
    };

    assert.deepEqual(
        {
            creator: data.dataset.creator,
            publisher: data.dataset.publisher,
            isAccessibleForFree: data.dataset.isAccessibleForFree,
            dateModified: data.dataset.dateModified,
            includedInDataCatalog: data.dataset.includedInDataCatalog,
        },
        {
            creator: observatory,
            publisher: observatory,
            isAccessibleForFree: true,
            dateModified: '2026-11-20',
            includedInDataCatalog: {
                '@type': 'DataCatalog',
                name: 'Development Finance Observatory Library',
                url: `${ORIGIN}/library`,
            },
        },
    );
    assert.deepEqual(data.dataset.distribution, {
        '@type': 'DataDownload',
        encodingFormat: 'text/csv',
        contentUrl: `${ORIGIN}${pinned(DATASET_FRAME)}`,
    });
    assert.equal(data.label, null);
});

test('a live chart reports the served period and leaves an unknown licence out', async () => {
    const [data] = await pageCharts(
        backend('live', () => Response.json(slotBody('2025-Q2', 'unknown'))),
        artifact,
        ORIGIN,
    );

    assert.ok(data?.dataset);
    assert.deepEqual(data.window, { start: '2025-Q2', end: '2025-Q2' });
    assert.deepEqual(
        [data.periodHeading, data.dataset.temporalCoverage],
        ['Period', '2025-04/2025-06'],
    );
    assert.equal(data.dataset.license, undefined);
    assert.equal(data.dataset.isBasedOn?.[0].license, undefined);
});

// The page's lead and source line for a description holding `lead` and `sources`.
const leadAndSources = async (
    lead: unknown,
    sources: { label: string; licence?: string }[],
    page = artifact,
) => {
    const body = slotBody('2023', 'unknown');
    const description: Record<string, unknown> = body.resolved_payload.description;

    description['sources'] = sources.map(({ label, licence }) => ({
        ref: `provenance/${label}`,
        label,
        licence,
    }));

    if (lead !== undefined) {
        description['lead'] = lead;
    }

    const [data] = await pageCharts(
        backend('live', () => Response.json(body)),
        page,
        ORIGIN,
    );

    assert.ok(data);

    return [data.lead, data.sourceLine];
};

test('the lead is the description sentence trimmed, and null when absent or empty', async () => {
    const wdi = [{ label: 'WDI' }];

    assert.equal(
        (await leadAndSources('  Health spending, 2023.  ', wdi))[0],
        'Health spending, 2023.',
    );
    nextCache.clear();
    assert.equal((await leadAndSources(undefined, wdi))[0], null);
    nextCache.clear();
    assert.equal((await leadAndSources('   ', wdi))[0], null);
    nextCache.clear();
    assert.equal((await leadAndSources(null, wdi))[0], null);
});

for (const [label, sources, line] of [
    [
        'one source with a licence',
        [{ label: 'WDI', licence: 'CC BY 4.0' }],
        'Source: WDI (CC BY 4.0).',
    ],
    [
        'several sources, a licence on one',
        [{ label: 'WDI', licence: 'CC BY 4.0' }, { label: 'OECD' }],
        'Sources: WDI (CC BY 4.0) and OECD.',
    ],
    [
        'a licence given as a URL',
        [{ label: 'WDI', licence: 'https://creativecommons.org/licenses/by/4.0/' }],
        'Source: WDI.',
    ],
    [
        'three sources, one repeated',
        [{ label: 'WDI' }, { label: 'OECD' }, { label: 'WDI' }, { label: 'IMF' }],
        'Sources: WDI, OECD, and IMF.',
    ],
    ['a source name ending in a full stop', [{ label: 'Eurostat Inc.' }], 'Source: Eurostat Inc.'],
    ['a licence that is not stated', [{ label: 'WDI', licence: 'Not stated' }], 'Source: WDI.'],
] as const) {
    test(`the source line for ${label}`, async () => {
        assert.equal((await leadAndSources(undefined, [...sources]))[1], line);
    });
}

test('a card with no sources has no source line', async () => {
    assert.equal((await leadAndSources(undefined, [], { ...artifact, sources: [] }))[1], null);
});

// A chart as `libraryChartsOf` takes it, with `sources` of its own.
const shownChart = (sources: { name: string; url: string | null; licence: string | null }[]) => ({
    id: 'a',
    position: 1,
    slot: 1,
    card: CARD,
    frame: DATASET_FRAME,
    held: {
        kind: 'chart' as const,
        id: 'a',
        chartType: 'line' as const,
        title: '',
        categories: [],
        series: [],
    },
    title: 'Chart',
    measure: null,
    lead: null,
    dataDate: null,
    dateModified: null,
    live: true,
    rows: [{ series: 'Kenya', period: '2023', value: 1, unit: 'USD' }],
    seriesHeading: 'Country' as const,
    sources: sources.map((source) => ({ key: source.name, ...source })),
    computed: false,
    rowsCoverFile: true,
});

test("the artifact's sources stand in for a single chart, and for no chart of a canvas", () => {
    const bare = shownChart([]);
    const line = (single: boolean) =>
        libraryChartsOf([bare], artifact, ORIGIN, { single })[0]?.sourceLine ?? null;
    const [second] = libraryChartsOf([{ ...bare, position: 2 }], artifact, ORIGIN, {
        single: false,
    });

    assert.equal(line(true), 'Source: World Development Indicators.');
    assert.equal(line(false), null);
    assert.ok(second.dataset);
    assert.equal(second.dataset.isBasedOn, undefined);
    assert.equal(second.dataset.license, undefined);
    assert.doesNotMatch(second.dataset.description, /Source:|World Development Indicators/);
    assert.equal(
        libraryChartsOf(
            [shownChart([{ name: 'OECD', url: null, licence: null }])],
            artifact,
            ORIGIN,
            { single: false },
        )[0]?.sourceLine,
        'Source: OECD.',
    );
});

test('two charts sharing an id are both shown, each with its own sources', () => {
    const first = shownChart([{ name: 'OECD', url: null, licence: null }]);
    const second = { ...shownChart([{ name: 'WDI', url: null, licence: null }]), position: 2 };

    assert.deepEqual(
        libraryChartsOf([first, second], artifact, ORIGIN, { single: false }).map(
            ({ sourceLine }) => sourceLine,
        ),
        ['Source: OECD.', 'Source: WDI.'],
    );
});

test("a computed card credits its inputs' sources, else DFO, and never its inputs", async () => {
    const inputs = new Set(['Gross ODA disbursements', 'Gross national income']);
    const read = async (description: unknown) => {
        const body = slotBody('2023', 'unknown');

        nextCache.clear();
        body.resolved_payload.description = description as typeof body.resolved_payload.description;

        const [data] = await pageCharts(
            backend('live', () => Response.json(body)),
            artifact,
            ORIGIN,
        );

        assert.ok(data?.dataset);

        return { ...data, dataset: data.dataset };
    };
    const [current, older] = [await read(computedCredited.input), await read(computedOlder.input)];

    assert.deepEqual(
        [current.sourceLine, older.sourceLine],
        [
            'Sources: OECD Creditor Reporting System (CRS) (OECD Terms and Conditions) and World Bank World Development Indicators (CC BY 4.0).',
            'Source: DFO calculation.',
        ],
    );
    assert.deepEqual(
        current.dataset.isBasedOn?.map(({ name }) => name),
        ['OECD Creditor Reporting System (CRS)', 'World Bank World Development Indicators'],
    );
    assert.equal(older.dataset.isBasedOn, undefined);
    for (const { dataset } of [current, older]) {
        assert.ok(!(dataset.isBasedOn ?? []).some(({ name }) => inputs.has(name)));
    }
});

test('a lead is cut at the schema cap', async () => {
    const long = `${'word '.repeat(80)}end`;
    const [lead] = await leadAndSources(long, [{ label: 'WDI' }]);

    assert.ok(typeof lead === 'string' && lead.length <= 300 && lead.endsWith('…'));
});

test('the lead follows the current read, not an earlier one', async () => {
    let lead = 'First wording.';
    const shares = backend('live', () => {
        const body = slotBody('2023', 'unknown');

        Object.assign(body.resolved_payload.description, { lead });

        return Response.json(body);
    });

    assert.equal((await pageCharts(shares, artifact, ORIGIN))[0]?.lead, 'First wording.');

    for (const key of nextCache.stored.keys()) {
        if (isCardEntry(key)) {
            nextCache.stored.delete(key);
        }
    }

    lead = 'Second wording.';
    assert.equal((await pageCharts(shares, artifact, ORIGIN))[0]?.lead, 'Second wording.');
});

for (const [label, answer, retryable, readsAfterTwo] of [
    ['a slot dfo-apis no longer has is kept as no data', 404, false, 1],
    ['a frame dfo-apis marks retryable is read again', 404, true, 2],
    ['a slot dfo-apis cannot serve for now is read again', 503, false, 2],
] as const) {
    test(label, async () => {
        let reads = 0;
        const shares = backend('live', () => {
            reads += 1;

            return Response.json(
                { code: answer === 503 ? 'service_unavailable' : 'frame_unavailable', retryable },
                { status: answer },
            );
        });

        assert.deepEqual(await pageCharts(shares, artifact, ORIGIN), []);
        assert.deepEqual(await pageCharts(shares, artifact, ORIGIN), []);
        assert.equal(reads, readsAfterTwo);
    });
}

test('a retryable refusal leaves the last good rows in the cache', async () => {
    let answer = (): Response => Response.json(slotBody('2023', 'unknown'));
    const shares = backend('live', () => answer());

    await pageCharts(shares, artifact, ORIGIN);

    const good = [...nextCache.stored].filter(([key]) => isCardEntry(key));

    nextCache.expire();
    answer = () => Response.json({ code: 'frame_unavailable', retryable: true }, { status: 404 });

    assert.deepEqual(await pageCharts(shares, artifact, ORIGIN), []);

    const current = [...nextCache.stored].filter(([key]) => isCardEntry(key));

    assert.equal(current.length, 1);
    assert.equal(current[0][1].data.body, good[0]?.[1].data.body);
    assert.equal(JSON.parse(current[0][1].data.body).state, 'read');

    answer = () => Response.json(slotBody('2024', 'unknown'));

    const [recovered] = await pageCharts(shares, artifact, ORIGIN);

    assert.deepEqual(
        recovered?.rows.map(({ period }) => period),
        ['2024', '2024', '2024'],
    );
});

test('the pinned CSV serves the frame the page showed from any server after the slot moves on', async () => {
    let moved = false;
    const reads: (Frame | null)[] = [];
    const queries: string[] = [];
    const served = backend('live', (frame) => {
        reads.push(frame);

        if (frame) {
            return Response.json(slotBody('2023', 'unknown', barChart('2023'), frame));
        }

        return Response.json(
            moved
                ? slotBody('2024', 'unknown', barChart('2024'), MOVED_FRAME)
                : slotBody('2023', 'unknown'),
        );
    });
    // Each slot route's query, as dfo-apis gets it.
    const shares: SharesBackend = {
        ...served,
        ...storeFetches((input, init) => {
            const url = new URL(String(input));

            if (url.pathname.includes('/slots/')) {
                queries.push(`${url.pathname.replace(/^.*\/slots\//, '')}?${url.searchParams}`);
            }

            return served.fetch(input, init);
        }),
    };
    const [page] = await pageCharts(shares, artifact, ORIGIN);
    const csv = (href: string) => csvOf(shares, href);

    assert.ok(page?.csvHref && page.dataset);
    assert.equal(page.csvHref, pinned(DATASET_FRAME));
    assert.equal(page.dataset.distribution.contentUrl, `${ORIGIN}${page.csvHref}`);
    assert.equal(page.dataset.dateModified, undefined);

    // Another server, whose cache holds nothing, after the slot moved on.
    moved = true;
    nextCache.clear();
    reads.length = 0;
    queries.length = 0;

    const response = await csv(page.csvHref);

    assert.equal(response.status, 200);
    assert.deepEqual(
        [
            response.headers.get('content-type'),
            response.headers.get('cache-control'),
            response.headers.get('link'),
            response.headers.get('content-disposition'),
        ],
        [
            'text/csv; charset=utf-8',
            'public, max-age=300, must-revalidate',
            `<${ORIGIN}/library/health-expenditure>; rel="cite-as"`,
            // The page's download saves under the same name.
            `attachment; filename="${page.download?.fileBase}.csv"`,
        ],
    );
    assert.equal(
        await response.text(),
        `slot 2 on ${DATASET_FRAME.spec_id}@${DATASET_FRAME.content_version}\r\n`,
    );
    // The share's data route reads the card and then the file, each naming
    // the card and frame of the link.
    const pin = `component_id=cmp_test0000&revision=2&spec_id=${DATASET_FRAME.spec_id}&content_version=${DATASET_FRAME.content_version}`;

    assert.deepEqual(reads, [DATASET_FRAME]);
    assert.deepEqual(queries, [`2?${pin}`, `2/data?format=csv&bundle=false&${pin}`]);

    // A second download confirms the cached card, then reads the file.
    queries.length = 0;
    assert.equal((await csv(page.csvHref)).status, 200);
    assert.deepEqual(queries, [`2?${pin}`, `2/data?format=csv&bundle=false&${pin}`]);

    // The unpinned address reads the file on the frame the slot serves now.
    const current = await csv(CSV);

    assert.equal(await current.text(), 'slot 2 on none\r\n');
});

test("the page's embed draws the frame its download serves after the slot moves on", async () => {
    let moved = false;
    const shares = backend('live', (frame) =>
        Response.json(
            frame
                ? slotBody('2023', 'unknown', barChart('2023'), frame)
                : moved
                  ? slotBody('2024', 'unknown', barChart('2024'), MOVED_FRAME)
                  : slotBody('2023', 'unknown'),
        ),
    );
    const [page] = await pageCharts(shares, artifact, ORIGIN);
    const pin = page?.download?.shared.pin;

    assert.deepEqual(pin, { card: CARD, frame: DATASET_FRAME });

    // The slot moves on before the browser loads the page's embed.
    moved = true;

    const src = new URL(hostEmbedPath(artifact.shareId, embedPinsOf([page])), ORIGIN);
    // The embed page's read: each card on the pin its URL names.
    const view = await readEmbedView({ shares }, await readShareRecord(shares, artifact.shareId), {
        pins: embedPinsOfQuery(src.searchParams.getAll('pin')),
        pinPolicy: 'hold',
    });
    const [chart] = embedCardsOf(view);

    // The server draws the card on the pin, so the embed's browser asks for
    // nothing, and its download names the frame the page's download serves.
    assert.deepEqual(view.drawn, ['health']);
    assert.deepEqual(cardsToFill(view, embedCardsOf(view))?.cardIds, []);
    assert.ok(chart?.kind === 'chart');
    assert.deepEqual(chart.frame, DATASET_FRAME);
    assert.deepEqual(sharedCardAddress(view, 'health')?.pin, pin);
});

test('a page reloaded at the share revision its embed found a card moved on under pins the current card', async (t) => {
    t.mock.method(console, 'warn', () => {});

    // A live card share whose slot 2 holds the card at `revision`, which a
    // replace raises with the share's own.
    let revision = 2;
    const shares: SharesBackend = {
        base: 'https://apis.example',
        nameCaller: () => {},
        ...storeFetches(async (input, init) => {
            const path = new URL(String(input)).pathname;

            // No verdict on a cached card, so the page draws its copy.
            if (new Headers(init?.headers).has('if-none-match')) {
                return Response.json(
                    { code: 'service_unavailable', retryable: true },
                    { status: 503 },
                );
            }

            if (path === `/internal/presentation/shares/${artifact.shareId}`) {
                return Response.json({
                    id: artifact.shareId,
                    kind: 'card',
                    mode: 'live',
                    title: artifact.title,
                    revision,
                    slots: [{ slot: 2, card: { ...CARD, revision, frame: DATASET_FRAME } }],
                    payload: { widgets: [{ id: 'health', kind: 'chart', turn: 1, slot: 1 }] },
                    created_at: '2026-11-28T00:00:00Z',
                });
            }

            const body = slotBody('2023', 'unknown');

            return etagReply(
                init,
                Response.json({
                    ...body,
                    revision,
                    resolved_payload: { ...body.resolved_payload, revision },
                }),
            );
        }),
    };
    // The page at `seenRevision`, and the lost cards of the embed it frames.
    const reload = async (seenRevision?: number) => {
        const charts = await pageCharts(shares, artifact, ORIGIN, { seenRevision });
        const pins = embedPinsOf(charts);
        const view = await readEmbedView(
            { shares },
            await readShareRecord(shares, artifact.shareId),
            { pins, pinPolicy: 'hold' },
        );

        return { revision: pins['health']?.card.revision, lost: view.lost };
    };

    assert.deepEqual(await reload(), { revision: 2, lost: [] });

    // A replace through dfo-apis, which expires no entry of the page's.
    revision = 3;

    assert.deepEqual(await reload(), { revision: 2, lost: ['health'] });
    assert.deepEqual(await reload(3), { revision: 3, lost: [] });
});

for (const [label, answer, refusal, expected] of [
    [
        'a frame the slot never served answers 404',
        () => Response.json({ code: 'frame_not_served', retryable: false }, { status: 404 }),
        404,
        'frame_not_served',
    ],
    [
        'a frame DFO no longer holds answers 410',
        () => Response.json({ code: 'frame_expired', retryable: false }, { status: 410 }),
        410,
        'frame_expired',
    ],
    // A card outside dfo-apis' shape has no data to serve.
    [
        "a card outside dfo-apis' shape answers 404 not_found",
        () => contractExempt(Response.json({ not: 'a card' }), 'a body outside the contract'),
        404,
        'not_found',
    ],
    // A reply that is not JSON can pass, so the next request may succeed.
    [
        'an unreadable reply answers 502',
        () => contractExempt(new Response('<html>Bad gateway</html>'), "a proxy's page"),
        502,
        'backend_invalid',
    ],
] as const) {
    test(`the pinned CSV: ${label}`, async () => {
        let refused = 0;
        const shares = backend('live', (frame) => {
            if (frame) {
                refused += 1;

                return answer();
            }

            return Response.json(slotBody('2024', 'unknown', barChart('2024'), MOVED_FRAME));
        });
        const csv = () => csvOf(shares, pinned(DATASET_FRAME));
        const response = await csv();
        const again = await csv();

        // A pin comes from a link, so its refusal is not kept.
        assert.deepEqual(
            [
                response.status,
                (await response.json()).code,
                response.headers.get('cache-control'),
                again.status,
                refused,
            ],
            [refusal, expected, 'no-store', refusal, 2],
        );
    });
}

// A share that holds slot 2 for one card, live until it is made a snapshot
// pinning `MOVED_FRAME`, whose slot answers `reply`, gone once taken down,
// and answering 503 while `down`. The site's owner writes reach dfo-apis through `shares`.
const switchingShare = () => {
    const state = {
        mode: 'live' as 'live' | 'snapshot',
        reply: DATASET_FRAME as Frame,
        gone: false,
        down: false,
    };
    const shape = (mode: 'live' | 'snapshot') =>
        shareBackend(
            mode,
            {
                kind: 'card',
                slots: [2],
                widgets: [{ id: 'health', kind: 'chart', turn: 1, slot: 1 }],
                frame: mode === 'snapshot' ? MOVED_FRAME : DATASET_FRAME,
            },
            () =>
                Response.json(
                    state.reply === MOVED_FRAME
                        ? slotBody('2024', 'unknown', barChart('2024'), MOVED_FRAME)
                        : slotBody('2023', 'unknown'),
                ),
        );
    const shares: SharesBackend = {
        ...shape('live'),
        ...storeFetches(async (input, init) => {
            if (init?.method === 'POST' && String(input).endsWith('/snapshot')) {
                state.mode = 'snapshot';
                state.reply = MOVED_FRAME;

                return Response.json({ id: artifact.shareId, mode: 'snapshot' });
            }

            if (init?.method === 'DELETE') {
                state.gone = true;

                return new Response(null, { status: 204 });
            }

            if (state.down) {
                return Response.json(
                    { code: 'service_unavailable', retryable: true },
                    { status: 503 },
                );
            }

            return state.gone
                ? Response.json({ code: 'not_found', retryable: false }, { status: 404 })
                : shape(state.mode).fetch(input, init);
        }),
    };
    const shown = async () =>
        (await pageCharts(shares, artifact, ORIGIN)).map(({ rows, csvHref, download }) => [
            rows.map(({ period }) => period),
            csvHref,
            download?.shared.live,
        ]);

    return { state, shares, shown };
};

// The owner's write token row, as `share_token` holds it.
const tokenDb = {
    select: () => ({
        from: () => ({ where: () => ({ limit: async () => [{ writeToken: 'tok' }] }) }),
    }),
    delete: () => ({ where: async () => undefined }),
} as unknown as ShareTokenDb;

for (const [label, action, takenDown, answer, after] of [
    [
        'snapshot',
        'snapshot',
        false,
        'done',
        [[['2024', '2024', '2024'], pinned(MOVED_FRAME), false]],
    ],
    ['delete', 'delete', false, 'done', []],
    ['repeat delete by the owner', 'delete', true, 'done', []],
] as const) {
    test(`an owner's ${label} through the site shows on the Library's next view`, async () => {
        const { state, shares, shown } = switchingShare();

        // Control: the live share fills its entries on the frame its slot serves.
        assert.deepEqual(await shown(), [[['2023', '2023', '2023'], pinned(DATASET_FRAME), true]]);

        state.gone = takenDown;

        const done = await ownerShareWrite(
            {
                db: tokenDb,
                backend: shares,
                expire: (id) => nextCache.revalidateTag(shareCacheTag(id)),
            },
            { shareId: artifact.shareId, userId: 'u1', action },
        );

        assert.equal(done, answer);
        assert.deepEqual(await shown(), after);
    });
}

test('a confirmed missing share expires the Library entry after owner deletion', async () => {
    const { state, shares, shown } = switchingShare();
    assert.deepEqual(await shown(), [[['2023', '2023', '2023'], pinned(DATASET_FRAME), true]]);
    state.gone = true;

    const backend = {
        ...shares,
        firstPartyFetch: async () => problemReply(404, 'not_found', { cause: 'share_not_found' }),
    };
    const result = await ownerShareWrite(
        {
            db: tokenDb,
            backend,
            expire: (id) => nextCache.revalidateTag(shareCacheTag(id)),
        },
        { shareId: artifact.shareId, userId: 'u1', action: 'delete' },
    );
    assert.equal(result, 'not_found');
    assert.deepEqual(await shown(), []);
});

test('a share made a snapshot directly through dfo-apis draws on its pinned frame once its record entry expires, never a live entry', async () => {
    const { state, shown } = switchingShare();

    assert.deepEqual(await shown(), [[['2023', '2023', '2023'], pinned(DATASET_FRAME), true]]);

    // Made a snapshot pinning the newer frame, which its slot serves. Until
    // the share's entry expires the page reads the share as live, and shows
    // what its slot serves now.
    state.mode = 'snapshot';
    state.reply = MOVED_FRAME;
    assert.deepEqual(await shown(), [[['2024', '2024', '2024'], pinned(MOVED_FRAME), true]]);

    // The share's entry, stored before its card's, expires first. The live
    // card entry is still fresh, and the snapshot does not read it.
    nextCache.expire('library-share-cards');
    assert.deepEqual(await shown(), [[['2024', '2024', '2024'], pinned(MOVED_FRAME), false]]);

    // A slot that answers the old frame under the snapshot draws nothing and
    // stores nothing.
    nextCache.clear();
    state.reply = DATASET_FRAME;
    assert.deepEqual(await shown(), []);
    assert.ok(![...nextCache.stored.keys()].some(isCardEntry));
});

// A share deleted directly through dfo-apis drops out at the next view, which
// asks about each cached card. A dfo-apis outage gives no verdict, so the
// cached cards answer until they are an hour old.
const drawnLive = [[['2023', '2023', '2023'], pinned(DATASET_FRAME), true]];

for (const [label, fault, within] of [
    ['a share dfo-apis deleted shows nothing', 'gone', []],
    ['a dfo-apis outage shows the cached cards for an hour', 'down', drawnLive],
] as const) {
    test(`a share's cached cards are asked about on every view: ${label}`, async (t) => {
        t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-11-29T00:00:00Z') });
        t.mock.method(console, 'warn', () => {});

        const { state, shown } = switchingShare();

        assert.deepEqual(await shown(), drawnLive);
        state[fault] = true;
        t.mock.timers.tick(SHARE_CARDS_MAX_AGE_MS);
        assert.deepEqual(await shown(), within);
        t.mock.timers.tick(1);
        assert.deepEqual(await shown(), []);
    });
}

// The share's read, then the card's on the pin, each held in turn.
for (const [label, held, entry] of [
    ["the share's", `/internal/presentation/shares/${artifact.shareId}`, 'library-share-cards'],
    [
        "the pinned card's",
        `/internal/presentation/shares/${artifact.shareId}/slots/2`,
        '-share-card,',
    ],
] as const) {
    test(`a pin check stops at its caller's deadline while ${label} read runs on to fill the cache`, async () => {
        const caller = new AbortController();
        const base = backend('snapshot', () => Response.json(slotBody('2023', 'unknown')));
        let release = () => {};
        const holding = new Promise<void>((resolve) => {
            release = resolve;
        });
        let heldSignal: AbortSignal | undefined;
        const shares: SharesBackend = {
            ...base,
            signal: caller.signal,
            ...storeFetches(async (input, init) => {
                if (new URL(String(input)).pathname === held) {
                    heldSignal = init?.signal ?? undefined;
                    await holding;
                }

                return base.fetch(input, init);
            }),
        };
        const settled = cachedSlotCheck(artifact.shareId)(shares, 2, {
            card: CARD,
            frame: DATASET_FRAME,
        }).catch((error: unknown) => error);

        for (let turn = 0; turn < 100 && !heldSignal; turn += 1) {
            await new Promise((resolve) => setImmediate(resolve));
        }

        assert.ok(heldSignal, 'the held read starts');
        caller.abort();
        // The held read runs under its own deadline, so the abort leaves it.
        assert.equal(heldSignal.aborted, false);

        const error = await settled;

        assert.ok(error instanceof SharesError, String(error));
        assert.equal(error.code, 'backend_timeout');
        release();

        const stored = () => [...nextCache.stored.keys()].some((key) => key.includes(entry));

        for (let turn = 0; turn < 100 && !stored(); turn += 1) {
            await new Promise((resolve) => setImmediate(resolve));
        }

        assert.ok(stored());
    });
}

test('a snapshot slot that answers another revision than the share names draws nothing and stores nothing', async () => {
    const answer = (revision: number) =>
        backend('snapshot', () => Response.json({ ...slotBody('2023', 'unknown'), revision }));

    // Control: the revision the share names.
    assert.equal((await pageCharts(answer(2), artifact, ORIGIN)).length, 1);
    nextCache.clear();
    assert.deepEqual(await pageCharts(answer(3), artifact, ORIGIN), []);
    assert.ok(![...nextCache.stored.keys()].some(isCardEntry));
});

test('a live slot that moved to a newer revision than the cached share names is drawn, and its link names it', async () => {
    const [data] = await pageCharts(
        backend('live', () => Response.json({ ...slotBody('2023', 'unknown'), revision: 3 })),
        artifact,
        ORIGIN,
    );

    assert.deepEqual(data?.rows, plotted);
    assert.equal(
        data?.csvHref,
        `${CSV}?${new URLSearchParams({ component_id: CARD.component_id, revision: '3', ...DATASET_FRAME })}`,
    );
});

test('two page cards of one slot each keep the facts their own kind draws', async () => {
    const page = (widgets: { id: string; kind: string }[]) =>
        pageCharts(
            shareBackend(
                'live',
                {
                    kind: 'canvas',
                    slots: [1],
                    widgets: widgets.map((widget) => ({ ...widget, turn: 1, slot: 0 })),
                },
                () => Response.json(slotBody('2023', 'CC BY 4.0', barChart('2023'))),
            ),
            artifact,
            ORIGIN,
        );
    const titled = async (widgets: { id: string; kind: string }[]) =>
        (await page(widgets)).map(({ id, dataset }) => [id, dataset?.name]);
    const chart = { id: 'spend', kind: 'chart' };
    const table = { id: 'rows', kind: 'table' };
    // Control: each card alone, on an empty cache.
    const [[, chartLabel], [, tableLabel]] = [
        ...(await titled([chart, { id: 'pad', kind: 'text' }])),
        ...(nextCache.clear(), await titled([{ id: 'pad', kind: 'text' }, table])),
    ];

    nextCache.clear();
    assert.notEqual(chartLabel, tableLabel);
    // The chart's entry is in the cache when the table on its slot is read,
    // under a share record read afresh.
    await page([chart]);

    for (const key of nextCache.stored.keys()) {
        if (key.includes('library-share-cards')) {
            nextCache.stored.delete(key);
        }
    }

    assert.deepEqual(await titled([chart, table]), [
        ['spend', chartLabel],
        ['rows', tableLabel],
    ]);
});

test('a pinned CSV of another card is refused before any slot read for a snapshot, and by dfo-apis for a live share, and stores nothing', async () => {
    // A snapshot's slot keeps its card, so the route refuses the pin itself.
    for (const [mode, expectedReads] of [
        ['snapshot', []],
        ['live', ['cmp_test0000@9']],
    ] as const) {
        nextCache.clear();

        const reads: string[] = [];
        const shares = backend(mode, () => Response.json(slotBody('2023', 'unknown')));
        // dfo-apis binds a pin to the card the slot holds: revision 2.
        const bound: SharesBackend = {
            ...shares,
            ...storeFetches((input, init) => {
                const query = new URL(String(input)).searchParams;
                const revision = query.get('revision');

                if (revision === null) {
                    return shares.fetch(input, init);
                }

                reads.push(`${query.get('component_id')}@${revision}`);

                return revision === String(CARD.revision)
                    ? shares.fetch(input, init)
                    : Promise.resolve(Response.json({ code: 'frame_not_served' }, { status: 404 }));
            }),
        };
        const response = await csvOf(
            bound,
            `${CSV}?${new URLSearchParams({ component_id: CARD.component_id, revision: '9', ...DATASET_FRAME })}`,
        );

        assert.deepEqual(
            [response.status, (await response.json()).code, reads],
            [404, 'frame_not_served', expectedReads],
            mode,
        );
        assert.ok(![...nextCache.stored.keys()].some(isCardEntry), mode);
    }
});

test('the CSV route takes a pin of all four values or none, and makes no read otherwise', async () => {
    const reads: string[] = [];
    const files: string[] = [];
    const served = backend('snapshot', () => Response.json(slotBody('2023', 'unknown')));
    const shares: SharesBackend = {
        ...served,
        ...storeFetches((input, init) => {
            const url = new URL(String(input));

            reads.push(url.pathname);

            if (url.pathname.endsWith('/data')) {
                files.push(url.search);
            }

            return served.fetch(input, init);
        }),
    };
    const pin = { component_id: 'cmp_test0000', revision: '2', ...DATASET_FRAME };

    for (const query of [
        { spec_id: pin.spec_id, content_version: pin.content_version },
        { ...pin, revision: '' },
        { ...pin, revision: '0' },
        { ...pin, revision: '2.5' },
        { component_id: pin.component_id, revision: pin.revision },
        // A card the share does not show, which a whole pin would answer 404.
        { card: 'cmp_none0000', component_id: pin.component_id },
        { card: 'cmp_none0000', ...pin, revision: 'x' },
    ] as Record<string, string>[]) {
        const response = await csvOf(shares, `${CSV}?${new URLSearchParams(query)}`);

        assert.deepEqual(
            [response.status, (await response.json()).code],
            [400, 'request_invalid'],
            JSON.stringify(query),
        );
    }

    assert.deepEqual(reads, []);
    assert.equal((await csvOf(shares, `${CSV}?${new URLSearchParams(pin)}`)).status, 200);
    assert.equal((await csvOf(shares, CSV)).status, 200);
    assert.deepEqual(files, [
        `?format=csv&bundle=false&${new URLSearchParams(pin)}`,
        '?format=csv&bundle=false',
    ]);
});

test('the CSV route answers 502 for a file cut off before its end, since it may be cached', async () => {
    const cut = () =>
        new Response(
            new ReadableStream({
                start: (controller) => {
                    controller.enqueue(new TextEncoder().encode('Country,Year\r\n'));
                    controller.error(new Error('connection reset'));
                },
            }),
            { headers: { 'content-type': 'text/csv' } },
        );
    const shares = backend(
        'snapshot',
        () => Response.json(slotBody('2023', 'unknown')),
        undefined,
        cut,
    );
    const response = await csvOf(shares, pinned(DATASET_FRAME));

    assert.deepEqual([response.status, (await response.json()).code], [502, 'backend_unreachable']);
    assert.equal(response.headers.get('cache-control'), 'no-store');
});

// The bar chart with every value missing: a card that draws no rows.
const valueless = (period: string) => {
    const chart = barChart(period);

    return {
        ...chart,
        series: chart.series.map((series) => ({
            ...series,
            points: series.points.map((point) => ({ ...point, value: null })),
        })),
    };
};

for (const [label, slot, expected] of [
    [
        "a slot answer outside dfo-apis' shape answers 404, and is kept",
        () => contractExempt(Response.json({ not: 'a card' }), 'a body outside the contract'),
        { status: 404, code: 'not_found', reads: 1 },
    ],
    [
        'a card that holds no value answers 404, confirmed on the next request',
        () => Response.json(slotBody('2023', 'unknown', valueless('2023'))),
        { status: 404, code: 'not_found', reads: 2 },
    ],
] as const) {
    test(`the CSV route: ${label}`, async () => {
        let reads = 0;
        const shares = backend('snapshot', () => {
            reads += 1;

            return slot();
        });
        const response = await csvOf(shares, CSV);

        await csvOf(shares, CSV);
        assert.deepEqual(
            { status: response.status, code: (await response.json()).code, reads },
            expected,
        );
    });
}

// Only a refusal under a permanent status is kept. A reply outside dfo-apis'
// shape names none, so it is a failed read, and the next request reads again.
for (const [label, share, expected] of [
    [
        'under its status, and keeps it',
        () => Response.json({ code: 'version_withdrawn', retryable: false }, { status: 410 }),
        [410, 'version_withdrawn', 'no-store', 1],
    ],
    [
        "outside dfo-apis' shape as a failed read, and keeps nothing",
        () => contractExempt(Response.json({ not: 'a share' }), 'a body outside the contract'),
        [502, 'backend_invalid', 'no-store', 2],
    ],
] as const) {
    test(`the CSV route answers the share's refusal ${label}`, async () => {
        let reads = 0;
        const shares: SharesBackend = {
            base: 'https://apis.example',
            nameCaller: () => {},
            ...storeFetches(async () => {
                reads += 1;

                return share();
            }),
        };
        const response = await csvOf(shares, CSV);

        await csvOf(shares, CSV);
        assert.deepEqual(
            [
                response.status,
                (await response.json()).code,
                response.headers.get('cache-control'),
                reads,
            ],
            expected,
        );
    });
}

test('a canvas serves each card it shows, under its own name and CSV address', async () => {
    const reads: number[] = [];
    const shares = shareBackend(
        'snapshot',
        {
            kind: 'canvas',
            slots: [1, 2, 3],
            widgets: [
                { id: 'spend', kind: 'chart', turn: 1, slot: 0 },
                { id: 'note', kind: 'text', turn: 1, title: 'Why', body: 'Words' },
                { id: 'rows', kind: 'table', turn: 1, slot: 1 },
                { id: 'gone', kind: 'chart', turn: 1, slot: 2 },
            ],
            extra: {
                removedIds: ['gone'],
                titles: { spend: 'Spending as a chart' },
            },
        },
        (n) => {
            reads.push(n);

            return Response.json(
                slotBody(
                    '2023',
                    'unknown',
                    n === 1 ? barChart('2023') : { ...countryTable('2022'), title: '' },
                ),
            );
        },
    );
    const data = await pageCharts(shares, artifact, ORIGIN);

    assert.deepEqual(
        data.map(({ id, label, dataset, csvHref }) => [
            id,
            label,
            dataset?.name,
            csvHref,
            dataset?.temporalCoverage,
            dataset?.dateModified,
        ]),
        [
            [
                'spend',
                'Spending as a chart',
                'Spending as a chart',
                pinned(DATASET_FRAME, { card: 'spend' }),
                '2023',
                '2026-11-28T00:00:00Z',
            ],
            [
                'rows',
                'Health expenditure per capita, chart 2',
                'Health expenditure per capita, chart 2',
                pinned(DATASET_FRAME, { card: 'rows' }),
                '2022',
                '2026-11-28T00:00:00Z',
            ],
        ],
    );
    assert.ok(data.every(({ dataset }) => dataset && dataset.description !== artifact.description));
    assert.deepEqual(reads.toSorted(), [1, 2]);

    const csv = async (card: string | null) => {
        const response = await csvOf(
            shares,
            card === null ? CSV : `${CSV}?${new URLSearchParams({ card })}`,
            { open: false },
        );

        return [response.status, (await response.text()).split(' on ')[0]];
    };

    assert.deepEqual(
        [await csv('rows'), await csv(null), (await csv('gone'))[0]],
        [[200, 'slot 2'], [200, 'slot 1'], 404],
    );
});

test('a canvas card whose read fails leaves the other cards their tables', async () => {
    let failing = true;
    const shares = shareBackend(
        'live',
        {
            kind: 'canvas',
            slots: [1, 2],
            widgets: [
                { id: 'spend', kind: 'chart', turn: 1, slot: 0 },
                { id: 'rows', kind: 'table', turn: 1, slot: 1 },
            ],
            extra: { titles: { rows: 'Spending by country' } },
        },
        (n) =>
            n === 1 && failing
                ? Response.json({ code: 'frame_unavailable', retryable: true }, { status: 404 })
                : Response.json(
                      slotBody(
                          '2023',
                          'unknown',
                          n === 1 ? barChart('2023') : countryTable('2022'),
                      ),
                  ),
    );

    // The failing card keeps its place among the share's data card ids.
    const { charts, drawn } = await libraryPageData(shares, artifact, ORIGIN, null);

    assert.deepEqual(
        [charts.map(({ id, label }) => [id, label]), drawn.dataIds],
        [[['rows', 'Spending by country']], ['spend', 'rows']],
    );

    // A CSV that names no card passes over the failing card.
    const first = await csvOf(shares, CSV);

    assert.deepEqual([first.status, await first.text()], [200, 'slot 2 on none\r\n']);

    failing = false;

    assert.deepEqual(
        (await pageCharts(shares, artifact, ORIGIN)).map(({ id }) => id),
        ['spend', 'rows'],
    );
});

test("a canvas of one chart keeps the chart's own name and card address", async () => {
    const [data, ...rest] = await pageCharts(
        shareBackend(
            'live',
            {
                kind: 'canvas',
                slots: [1],
                widgets: [{ id: 'spend', kind: 'chart', turn: 1, slot: 0 }],
                extra: { titles: { spend: 'Spending as a chart' } },
            },
            () => Response.json(slotBody('2023', 'unknown')),
        ),
        artifact,
        ORIGIN,
    );

    assert.deepEqual(rest, []);
    assert.deepEqual(
        [data?.label, data?.dataset?.name, data?.dataset?.distribution.contentUrl],
        [null, 'Spending as a chart', `${ORIGIN}${pinned(DATASET_FRAME, { card: 'spend' })}`],
    );
});

const plotted = countries.map(({ label, value }) => ({
    series: label,
    period: '2023',
    value,
    unit: 'USD',
}));

// A key number of the same measure, as dfo-apis serves a stat card: its one
// headline value.
const keyNumber = (period: string) => ({
    type: 'stat_card',
    title: describedChart.component.title,
    value: 91.127,
    label: 'Kenya',
    period,
    unit: 'USD',
});

for (const [label, component, card, rows] of [
    ['a table saved as a bar chart', countryTable, { kind: 'table', view: 'chart-bar' }, plotted],
    ['a table in its own view', countryTable, { kind: 'table' }, plotted],
    ['a chart saved as a table', barChart, { kind: 'chart', view: 'chart-table' }, plotted],
    [
        'a key number',
        keyNumber,
        { kind: 'key_number' },
        [{ series: 'Kenya', period: '2023', value: 91.127, unit: 'USD' }],
    ],
] as const) {
    test(`${label} serves the rows its values make, whatever view the share saved`, async () => {
        const [data] = await pageCharts(
            backend(
                'snapshot',
                () => Response.json(slotBody('2023', 'CC BY 4.0', component('2023'))),
                card,
            ),
            artifact,
            ORIGIN,
        );

        assert.deepEqual(data?.rows ?? null, rows);
    });
}

test("a key number's card shows its lead, source line, CSV link, headings and Dataset", async () => {
    const body = slotBody('2023', 'CC BY 4.0', keyNumber('2023'));

    const description: Record<string, unknown> = body.resolved_payload.description;

    description['lead'] = 'Kenya spent US$91 per person on health in 2023.';

    const shares = backend('snapshot', () => Response.json(body), { kind: 'key_number' });
    const [data] = await pageCharts(shares, artifact, ORIGIN);
    const csv = await csvOf(shares, pinned(DATASET_FRAME));

    assert.ok(data);
    assert.deepEqual(
        [data.lead, data.sourceLine, data.csvHref, data.dataset?.distribution.contentUrl],
        [
            'Kenya spent US$91 per person on health in 2023.',
            'Source: World Development Indicators (CC BY 4.0).',
            pinned(DATASET_FRAME),
            `${ORIGIN}${pinned(DATASET_FRAME)}`,
        ],
    );
    assert.deepEqual(
        [data.seriesHeading, data.periodHeading, data.window, data.totalRows],
        ['Country', 'Year', { start: '2023', end: '2023' }, 1],
    );
    assert.deepEqual(
        [csv.status, await csv.text()],
        [200, `slot 2 on ${DATASET_FRAME.spec_id}@${DATASET_FRAME.content_version}\r\n`],
    );
});

test('a key number with a change keeps its row and CSV link, and no Dataset claims its file', async () => {
    const shares = backend(
        'snapshot',
        () =>
            Response.json(
                slotBody('2023', 'CC BY 4.0', {
                    ...keyNumber('2023'),
                    change: { derivation: 'difference', basis: ['2019', '2023'], value: 12.5 },
                }),
            ),
        { kind: 'key_number' },
    );
    const [data] = await pageCharts(shares, artifact, ORIGIN);

    assert.ok(data);
    assert.deepEqual(
        [data.rows.map(({ period }) => period), data.csvHref, data.dataset, Boolean(data.fileNote)],
        [['2023'], pinned(DATASET_FRAME), null, true],
    );
});

// A card whose values make no rows, with `lead`, and with the source it
// credits unless `bare`; `bare` also drops the artifact's sources.
const rowless = (lead: string | null, bare: boolean) => {
    const body = slotBody('2023', 'CC BY 4.0', valueless('2023'));
    const description: Record<string, unknown> = body.resolved_payload.description;

    description['lead'] = lead;

    if (bare) {
        description['sources'] = [];
    }

    return { body, artifact: bare ? { ...artifact, sources: [] } : artifact };
};

for (const [label, lead, bare, expected] of [
    [
        'shows its lead and source line, with no table, CSV or Dataset',
        'Health spending per person, by country.',
        false,
        [
            [
                'Health spending per person, by country.',
                'Source: World Development Indicators (CC BY 4.0).',
                [],
                null,
                null,
                null,
            ],
        ],
    ],
    ['with no lead and no source has nothing to show and is left out', null, true, []],
] as const) {
    test(`a card whose values make no rows ${label}`, async () => {
        const { body, artifact: shown } = rowless(lead, bare);
        const data = await pageCharts(
            backend('snapshot', () => Response.json(body)),
            shown,
            ORIGIN,
        );

        assert.deepEqual(
            data.map(({ lead, sourceLine, rows, window, csvHref, dataset }) => [
                lead,
                sourceLine,
                rows,
                window,
                csvHref,
                dataset,
            ]),
            expected,
        );
    });
}

test('the page shows the wording of its current read on an unmoved frame', async () => {
    let measure = 'current health expenditure per capita';
    const shares = backend('live', () => {
        const body = slotBody('2023', 'unknown');

        body.resolved_payload.description.about.measure.label = measure;

        return Response.json(body);
    });

    await pageCharts(shares, artifact, ORIGIN);

    // The current read's entry runs out while the frame's entry is kept.
    for (const key of nextCache.stored.keys()) {
        if (isCardEntry(key)) {
            nextCache.stored.delete(key);
        }
    }

    measure = 'health expenditure per person';

    const [data] = await pageCharts(shares, artifact, ORIGIN);

    assert.equal(data?.dataset?.variableMeasured, 'health expenditure per person');
});

test('a pinned read dfo-apis answers on another frame is refused and not kept', async () => {
    let reads = 0;
    const shares = backend('live', (frame) => {
        reads += frame ? 1 : 0;

        return Response.json(slotBody('2024', 'unknown', barChart('2024'), MOVED_FRAME));
    });
    const csv = () => csvOf(shares, pinned(DATASET_FRAME));
    const response = await csv();

    await csv();
    assert.deepEqual(
        [
            response.status,
            (await response.json()).code,
            response.headers.get('cache-control'),
            reads,
        ],
        [502, 'card_mismatch', 'no-store', 2],
    );
    assert.ok(![...nextCache.stored.keys()].some((key) => isCardEntry(key)));
});

test('a live chart whose read names no frame keeps its lead, source line and table, with no CSV or Dataset', async () => {
    const body = slotBody('2023', 'CC BY 4.0', barChart('2023'), null);

    Object.assign(body.resolved_payload.description, { lead: 'Health spending, 2023.' });

    const [data, ...rest] = await pageCharts(
        backend('live', () => Response.json(body)),
        artifact,
        ORIGIN,
    );

    assert.deepEqual(rest, []);
    assert.deepEqual(
        [data?.lead, data?.sourceLine, data?.rows, data?.csvHref, data?.dataset],
        [
            'Health spending, 2023.',
            'Source: World Development Indicators (CC BY 4.0).',
            plotted,
            null,
            null,
        ],
    );
});

test('a slot read that fails after the page gave up is logged', async (t) => {
    const warn = t.mock.method(console, 'warn', () => {});
    let pending: Promise<unknown> | undefined;
    const slow = backend('snapshot', async () => {
        await new Promise((resolve) => setTimeout(resolve, 30));

        return Response.json({ code: 'service_unavailable', retryable: true }, { status: 503 });
    });

    await pageCharts(slow, artifact, ORIGIN, {
        deadlineMs: 5,
        waitUntil: (read) => {
            pending = read;
        },
    });
    await pending;
    assert.deepEqual(
        warn.mock.calls.map(({ arguments: [, fields] }) => fields),
        [
            { share: artifact.shareId, card: 'health', code: 'page_deadline' },
            { share: artifact.shareId, card: 'health', code: 'service_unavailable' },
        ],
    );
});

test('a slow slot read leaves the page without the table, then fills the cache, which answers a slow check', async () => {
    let reads = 0;
    let pending: Promise<unknown> | undefined;
    const slow = backend('snapshot', async () => {
        reads += 1;
        await new Promise((resolve) => setTimeout(resolve, 100));

        return Response.json(slotBody('2023', 'unknown'));
    });

    const late = await pageCharts(slow, artifact, ORIGIN, {
        deadlineMs: 10,
        waitUntil: (read) => {
            pending = read;
        },
    });

    assert.deepEqual(late, []);
    assert.ok(pending);
    await pending;

    const [cached] = await pageCharts(slow, artifact, ORIGIN, { deadlineMs: 10 });

    assert.deepEqual(cached?.rows, plotted);
    assert.equal(reads, 2);
});

test("the page's reads start four at a time, and none after the batch's fill window", async () => {
    const slots = Array.from({ length: 12 }, (_, n) => n + 1);
    let asked = 0;
    let inFlight = 0;
    let most = 0;
    const pending: Promise<unknown>[] = [];
    const held = shareBackend(
        'live',
        {
            kind: 'canvas',
            slots,
            widgets: slots.map((n) => ({ id: `c${n}`, kind: 'chart', turn: 1, slot: n - 1 })),
        },
        () => Response.json(slotBody('2023', 'unknown')),
    );
    // Every slot card read holds its answer until its request is given up.
    const shares: SharesBackend = {
        ...held,
        ...storeFetches((input, init) => {
            if (!/\/slots\/\d+$/.test(new URL(String(input)).pathname)) {
                return held.fetch(input, init);
            }

            asked += 1;
            inFlight += 1;
            most = Math.max(most, inFlight);

            return new Promise((_resolve, reject) => {
                const signal = init?.signal;
                const give = () => {
                    inFlight -= 1;
                    reject(signal?.reason);
                };

                if (signal?.aborted) {
                    give();
                }

                signal?.addEventListener('abort', give);
            });
        }),
    };

    const data = await pageCharts(shares, artifact, ORIGIN, {
        deadlineMs: 5,
        fillMs: 30,
        waitUntil: (read) => pending.push(read),
    });

    assert.deepEqual(data, []);
    await Promise.all(pending);
    // The first wave started; the queued reads never did.
    assert.deepEqual([asked, most], [4, 4]);
});

for (const [label, description, check] of [
    [
        'a one-character description gives way to one built from the chart',
        'x',
        (text: string) => {
            assert.ok(text.length >= 50);

            for (const part of [
                'Current health expenditure per capita',
                'Kenya',
                'Niger',
                '2023',
            ]) {
                assert.ok(text.includes(part), part);
            }

            assert.ok(text.includes('World Development Indicators'));
        },
    ],
    [
        'a long enough description is kept',
        artifact.description,
        (text: string) => assert.equal(text, artifact.description),
    ],
    [
        'a description over 5,000 characters is clipped',
        'word '.repeat(1_200),
        (text: string) => assert.ok(text.length <= 5_000 && text.length > 4_000),
    ],
] as const) {
    test(label, async () => {
        const [data] = await pageCharts(
            backend('snapshot', () => Response.json(slotBody('2023', 'unknown'))),
            { ...artifact, description },
            ORIGIN,
        );

        assert.ok(data?.dataset);
        check(data.dataset.description);
    });
}

// Rows for `series` in each of `periods`, in that order.
const rowsOf = (periods: readonly string[], series: number) =>
    periods.flatMap((period) =>
        Array.from({ length: series }, (_, n) => ({
            series: `S${n}`,
            period,
            value: n,
            unit: null,
        })),
    );
const years = (from: number, to: number) =>
    Array.from({ length: to - from + 1 }, (_, n) => String(from + n));
const periodsOf = (rows: readonly { period: string }[]) => [
    ...new Set(rows.map(({ period }) => period)),
];

test('a table over its limit keeps the newest whole periods in their own order', () => {
    // 2000-2023 at 100 series is 2,400 rows; two whole years fit in 250.
    assert.deepEqual(periodsOf(recentRows(rowsOf(years(2000, 2023), 100), 250)), ['2022', '2023']);
    // Rows newest first stay in that order.
    assert.deepEqual(periodsOf(recentRows(rowsOf(years(2000, 2023).toReversed(), 100), 250)), [
        '2023',
        '2022',
    ]);
    // An interval ending last counts as the newest period.
    assert.deepEqual(periodsOf(recentRows(rowsOf(['2021', '2015/2023', '2022'], 2), 4)), [
        '2015/2023',
        '2022',
    ]);
    // A newest period over the limit gives its first rows.
    assert.deepEqual(
        recentRows(rowsOf(['2022', '2023'], 300), 250).map(({ series, period }) => [
            series,
            period,
        ]),
        rowsOf(['2023'], 250).map(({ series, period }) => [series, period]),
    );
    assert.equal(recentRows(rowsOf(['2023'], 5), 0).length, 0);
});

test('the page spends its row budget across cards in page order', async () => {
    const [data] = await pageCharts(
        backend('snapshot', () => Response.json(slotBody('2023', 'unknown'))),
        artifact,
        ORIGIN,
    );

    assert.ok(data);

    const card = (id: string, rows: ReturnType<typeof rowsOf>) => ({
        ...data,
        id,
        rows,
        totalRows: rows.length,
    });
    const charts = [
        card('big', rowsOf(years(2016, 2023), 250)),
        card('small', rowsOf(['2023'], 40)),
        ...Array.from({ length: 22 }, (_, n) => card(`c${n}`, rowsOf(years(2000, 2023), 84))),
    ];
    const shown = withRowBudget(charts);
    const total = shown.reduce((sum, { rows }) => sum + rows.length, 0);

    assert.deepEqual(
        shown
            .slice(0, 3)
            .map(({ rows, totalRows, shownWindow }) => [rows.length, totalRows, shownWindow]),
        [
            [250, 2_000, { start: '2023', end: '2023' }],
            [40, 40, { start: '2023', end: '2023' }],
            [168, 2_016, { start: '2022', end: '2023' }],
        ],
    );
    assert.ok(total <= 1_500, `${total} rows`);
    // A card the budget has run out for shows no rows.
    assert.deepEqual(shown.at(-1)?.rows, []);
    assert.equal(shown.at(-1)?.shownWindow, null);
    assert.equal(shown.at(-1)?.totalRows, 2_016);
    // The Dataset block still covers the whole frame.
    assert.equal(shown[0].dataset, data.dataset);

    // The largest page: 24 cards of 2,000 rows.
    const largest = withRowBudget(
        Array.from({ length: 24 }, (_, n) => card(`l${n}`, rowsOf(years(2004, 2023), 100))),
    );

    assert.equal(
        largest.reduce((sum, { rows }) => sum + rows.length, 0),
        1_500,
    );
});

test('a page cuts a large table to its newest periods and links the whole frame', async () => {
    // 30 countries over 2014-2023: 300 rows, of which eight whole years fit.
    const table = {
        ...countryTable('2023'),
        rows: years(2014, 2023).flatMap((period) =>
            Array.from({ length: 30 }, (_, n) => ({
                series_id: 's_health',
                dimensions: { country: `Country ${n}` },
                period,
                unit: 'USD',
                value: n,
            })),
        ),
    };
    const [data] = await pageCharts(
        backend('snapshot', () => Response.json(slotBody('2023', 'unknown', table)), {
            kind: 'table',
        }),
        artifact,
        ORIGIN,
    );

    assert.ok(data?.dataset);
    assert.deepEqual(
        [data.rows.length, data.totalRows, data.shownWindow, data.window],
        [240, 300, { start: '2016', end: '2023' }, { start: '2014', end: '2023' }],
    );
    assert.equal(data.dataset.temporalCoverage, '2014/2023');
    assert.equal(data.dataset.distribution.contentUrl, `${ORIGIN}${pinned(DATASET_FRAME)}`);
});

const revoked = () =>
    Response.json(
        { code: 'frame_unavailable', cause: { code: 'revoked' }, retryable: false },
        { status: 404 },
    );
const served = () => Response.json(slotBody('2023', 'unknown'));
const down = () => Response.json({ code: 'service_unavailable', retryable: true }, { status: 503 });
const slotted = (slot: number) => ({ id: `c${slot}`, kind: 'chart', turn: 1, slot: slot - 1 });
const stored = (id: string) => ({
    ...countryTable('2023'),
    id,
    kind: 'table',
    title: 'Kept',
    turn: 1,
});
// A stored card as dfo-apis serves it once withdrawn.
const notedAsGone = (id: string) => ({
    id,
    kind: 'text',
    turn: 1,
    title: 'Card withdrawn',
    body: '',
});

// A share whose record and slot answers a test changes between views, and the reads it got.
const changing = () => {
    const state = {
        record: (): Shape | Response | Promise<Response> => assert.fail('no record'),
        slot: (n: number): Response | Promise<Response> => assert.fail(`slot ${n} read`),
        records: 0,
        cards: 0,
    };
    const shares: SharesBackend = {
        base: 'https://apis.example',
        nameCaller: () => {},
        ...storeFetches(async (input, init) => {
            const ofRecord = /\/shares\/[^/]+$/.test(new URL(String(input)).pathname);

            state[ofRecord ? 'records' : 'cards'] += 1;

            const record = ofRecord
                ? await state.record()
                : { kind: 'canvas' as const, slots: [], widgets: [] };

            return record instanceof Response
                ? record
                : shareBackend('live', record, (n) => state.slot(n)).fetch(input, init);
        }),
    };
    const view = async (
        page: Partial<Parameters<typeof libraryPageData>[1]> = {},
        options?: Parameters<typeof libraryPageData>[4],
    ) => {
        Object.assign(state, { records: 0, cards: 0 });

        return libraryPageData(shares, { ...artifact, ...page }, ORIGIN, null, options);
    };

    return { state, view };
};

test('a share is withdrawn once dfo-apis withdrew every data card it shows, cached or not, and on no other answer', async (t) => {
    t.mock.method(console, 'warn', () => {});

    const missing = () =>
        Response.json({ code: 'frame_expired', retryable: false }, { status: 410 });
    const unknown = () => Response.json({ code: 'not_found', retryable: false }, { status: 404 });
    const note = { id: 'note', kind: 'text', turn: 1, body: 'Words' };

    for (const [label, answers, expected, more = [], kind = 'canvas'] of [
        ['a card', [revoked], true, [], 'card'],
        ['one card and a note', [revoked], true, [note]],
        ['every card', [revoked, revoked, revoked], true],
        ['the last card stands', [revoked, served], false],
        ['the first card stands', [served, revoked], false],
        ['a card past its keeping', [revoked, missing], false],
        ['a card dfo-apis does not know', [revoked, unknown], false],
        ['a card with no answer', [revoked, down], false],
    ] as [string, (() => Response)[], boolean, Record<string, unknown>[]?, Shape['kind']?][]) {
        const { state, view } = changing();
        const slots = answers.map((_, n) => n + 1);

        nextCache.clear();
        state.record = () => ({ kind, slots, widgets: [...slots.map(slotted), ...more] });
        state.slot = (n) => answers[n - 1]!();
        assert.equal((await view()).withdrawn, expected, `${label}, first view`);

        nextCache.clear();
        state.slot = served;
        assert.equal((await view()).withdrawn, false, label);
        // The cards as that view cached them.
        state.slot = (n) => answers[n - 1]!();
        assert.equal((await view()).withdrawn, expected, label);
        assert.deepEqual([state.records, state.cards], [0, slots.length], label);
    }
});

for (const count of [12, 24]) {
    test(`a page of ${count} withdrawn cards is withdrawn on one read of each, though none answers before four are asked`, async () => {
        const { state, view } = changing();
        const slots = Array.from({ length: count }, (_, n) => n + 1);
        let waiting: (() => void)[] = [];

        state.record = () => ({ kind: 'canvas', slots, widgets: slots.map(slotted) });
        state.slot = async () => {
            await new Promise<void>((resolve) => {
                waiting.push(resolve);

                if (waiting.length === 4) {
                    waiting.forEach((release) => release());
                    waiting = [];
                }
            });

            return revoked();
        };

        const { withdrawn, drawn } = await view();

        assert.deepEqual([withdrawn, drawn.withdrawn.length], [true, count]);
        assert.deepEqual([state.records, state.cards], [1, count]);
    });
}

test('a share is withdrawn when dfo-apis refuses it whole, or serves its stored cards back as notes', async (t) => {
    t.mock.method(console, 'warn', () => {});

    const { state, view } = changing();
    const notes = () => ({ kind: 'canvas' as const, slots: [], widgets: [notedAsGone('gone')] });
    const cite = { sources: ['OECD CRS'], title: 'Aid' };

    for (const [label, record, page, expected] of [
        ['refused as withdrawn', revoked, {}, true],
        ['unknown', () => Response.json({ code: 'not_found' }, { status: 404 }), {}, false],
        ['no answer', down, {}, false],
        ['a canvas that cites a card', notes, { cardCites: [cite] }, true],
        ['a canvas that dates a card', notes, { cardDates: [{}] as never }, true],
        ['a chart', notes, { kind: 'chart' }, true],
        ['a canvas published with notes alone', notes, {}, false],
        ['a dataset', notes, { kind: 'data' }, false],
    ] as [string, typeof state.record, Parameters<typeof view>[0], boolean][]) {
        nextCache.clear();
        state.record = record;
        assert.equal((await view(page)).withdrawn, expected, label);
    }
});

test('a stored card withdrawn after the record was cached is gone at the next view, and stands without an answer', async (t) => {
    t.mock.method(console, 'warn', () => {});
    t.mock.timers.enable({ apis: ['Date'], now: Date.now() });

    const cite = { cardCites: [{ sources: ['OECD CRS'], title: 'Aid', card: 'kept' }] };

    for (const slots of [[], [1]]) {
        const { state, view } = changing();
        const shape = (card: Record<string, unknown>): Shape => ({
            kind: 'canvas',
            slots,
            widgets: [...slots.map(slotted), card],
        });

        nextCache.clear();
        state.record = () => shape(stored('kept'));
        state.slot = revoked;
        assert.equal((await view(cite)).withdrawn, false);

        t.mock.timers.tick(1_000);
        state.record = down;
        assert.equal((await view(cite)).withdrawn, false);

        state.record = () => shape(notedAsGone('kept'));

        const { withdrawn, drawn } = await view(cite);

        assert.deepEqual([withdrawn, drawn.dataIds.includes('kept')], [true, false]);
        assert.equal(state.records, 1);
    }
});

test("a card that moved keeps the share's saved title only on a record read for that view", async (t) => {
    t.mock.method(console, 'warn', () => {});
    t.mock.timers.enable({ apis: ['Date'], now: Date.now() });

    const { state, view } = changing();
    const typed = 'Ethiopia received 1913.2 million';
    const own = describedChart.component.title.text;
    const shape = (titles: Record<string, string>) => (): Shape => ({
        kind: 'canvas',
        slots: [1],
        widgets: [slotted(1)],
        extra: { titles },
    });
    const shown = async (deadlineMs?: number) => {
        const { charts, drawn } = await view({}, { deadlineMs });

        assert.equal(charts[0]?.title, drawn.charts[0]?.title);

        return [drawn.charts[0]?.title, state.records];
    };

    state.record = shape({ c1: typed });
    state.slot = served;
    assert.deepEqual(await shown(), [typed, 1]);

    // The card stands on the frame it was shared on.
    t.mock.timers.tick(1_000);
    assert.deepEqual(await shown(), [typed, 0]);

    state.slot = () => Response.json(slotBody('2024', 'unknown', barChart('2024'), MOVED_FRAME));

    // dfo-apis still gives the title, leaves it out, fails, and does not answer in time.
    for (const [record, title, deadlineMs] of [
        [shape({ c1: typed }), typed],
        [shape({}), own],
        [down, own],
        [() => new Promise<Response>(() => {}), own, 100],
    ] as [typeof state.record, string, number?][]) {
        state.record = record;
        assert.deepEqual(await shown(deadlineMs), [title, 1]);
    }
});
