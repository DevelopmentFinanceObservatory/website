import assert from 'node:assert/strict';
import test, { beforeEach } from 'node:test';

// Before shareData.ts, which loads next/cache.
import { nextCache } from '../../test/nextCacheStub.ts';
import type { ShareRecord, SharesBackend } from '../../chat/apisShares.ts';
import { shareChartData, shareCsvResponse, warmShareChartData } from '../shareData.ts';
import { embedFallbackResponse } from '../embedFallback.ts';
import { DATASET_FRAME, slotRead } from './fixtures/component-read.ts';
import describedChart from './fixtures/descriptions/envelope-line-chart-described.json' with { type: 'json' };

const SHARE = 'Ab3dEf7h';
const SHARE_PATH = `/api/presentation/shares/${SHARE}`;
// The title the fixture's chart carries.
const WIDGET_TITLE = 'Gross disbursements to Nigeria for health, 2010 to 2024';
const LEAD = 'Health expenditure per capita was highest for Niger at US$649 in 2023.';

const countries = [
    { ref: 'country/KEN', label: 'Kenya', value: 91.127 },
    { ref: 'country/NER', label: 'Niger', value: 649.3679 },
];

// A bar chart plotting `countries` in `period`.
const barChart = (period: string) => ({
    ...describedChart.component,
    type: 'bar_chart',
    category_axis: { mode: 'entity', category_dimension: 'country', period },
    series: countries.map(({ label, value }) => ({
        label,
        unit: 'USD',
        points: [{ period, value }],
    })),
});

// A key number of the same measure, as dfo-apis serves a stat card: its one
// headline value, Kenya's in `period`.
const keyNumber = (period: string) => ({
    type: 'stat_card',
    title: describedChart.component.title,
    value: countries[0].value,
    label: countries[0].label,
    period,
    unit: 'USD',
});

// dfo-apis' read of a slot whose card is `component`, by default a bar chart
// of `countries` in `period`.
const slotBody = (period: string, component: Record<string, unknown> = barChart(period)) => {
    const body = slotRead('cmp_test', 2, DATASET_FRAME);

    return {
        ...body,
        resolved_payload: {
            ...body.resolved_payload,
            component,
            description: {
                ...describedChart.description,
                lead: LEAD,
                about: {
                    measure: { label: 'current health expenditure per capita', definition: null },
                    drawn: {
                        dimensions: [
                            {
                                property: { ref: 'observationAbout', label: 'country' },
                                count: 2,
                                of: 2,
                                values: countries,
                            },
                        ],
                    },
                },
                sources: [
                    {
                        ref: 'provenance/WorldDevelopmentIndicators',
                        label: 'World Development Indicators',
                        licence: 'CC BY 4.0',
                    },
                ],
            },
        },
    };
};

const rowsIn = (period: string) =>
    countries.map(({ label, value }) => ({ series: label, period, value, unit: 'USD' }));

// A share whose payload widgets draw slots `slots`, as the page's own read
// (`getShare`) gives it.
const record = (
    kind: ShareRecord['kind'],
    mode: ShareRecord['mode'],
    widgets: Record<string, unknown>[],
    slots: number[],
): ShareRecord => ({
    id: SHARE,
    kind,
    mode,
    title: 'Health spending',
    slots: slots.map((slot) => ({
        slot,
        card: { component_id: 'cmp_test', revision: 2, frame: DATASET_FRAME },
    })),
    payload: { widgets, titles: { health: 'Health spending per person' } },
    createdAt: '2026-11-28T00:00:00Z',
});

// dfo-apis, answering slot `n` with `slot(n)`. With `share`, it answers a
// read of the share with it; without, it refuses that read, which the
// section must not make.
const backend = (
    slot: (n: number) => Response | Promise<Response>,
    share?: ShareRecord,
): SharesBackend => ({
    base: 'https://apis.example',
    nameCaller: () => {},
    fetch: async (input) => {
        const { pathname } = new URL(String(input));

        if (share && pathname === SHARE_PATH) {
            const { createdAt, ...rest } = share;

            return Response.json({ ...rest, created_at: createdAt });
        }

        const [, n] = new RegExp(`^${SHARE_PATH}/slots/(\\d+)$`).exec(pathname) ?? [];

        assert.ok(n, `unexpected read ${pathname}`);

        return slot(Number(n));
    },
});

// A card share whose one card, `health`, a chart unless `kind` says
// otherwise, reads slot 2.
const cardShare = (mode: ShareRecord['mode'], kind = 'chart') =>
    record('card', mode, [{ id: 'health', kind, turn: 1, slot: 1 }], [2]);

// The page's CSV link for slot `slot`, pinned to the fixture's frame.
const pinnedCsv = (slot: number) =>
    `/s/${SHARE}/data.csv?${new URLSearchParams({ slot: String(slot), ...DATASET_FRAME })}`;

beforeEach(nextCache.clear);

for (const [kind, component, rows] of [
    ['chart', barChart('2023'), rowsIn('2023')],
    ['key_number', keyNumber('2023'), rowsIn('2023').slice(0, 1)],
] as const) {
    test(`a card share's ${kind} section shows its table, lead, sources and pinned CSV link`, async () => {
        const cards = await shareChartData(
            backend(() => Response.json(slotBody('2023', component))),
            cardShare('live', kind),
        );

        assert.deepEqual(
            cards.map(({ id, title, caption, lead, sourceLine, csvHref, rows, window }) => ({
                id,
                title,
                caption,
                lead,
                sourceLine,
                csvHref,
                rows,
                window,
            })),
            [
                {
                    id: 'health',
                    title: 'Health spending per person',
                    caption: 'current health expenditure per capita',
                    lead: LEAD,
                    sourceLine: 'Source: World Development Indicators (CC BY 4.0).',
                    csvHref: pinnedCsv(2),
                    rows,
                    window: { start: '2023', end: '2023' },
                },
            ],
        );
    });
}

test("a conversation share's section lists its data cards in canvas order and skips notes", async () => {
    const share = record(
        'conversation',
        'live',
        [
            { id: 'first', kind: 'chart', turn: 1, slot: 0 },
            { id: 'note', kind: 'text', turn: 1, title: 'Why', body: 'Words' },
            { id: 'second', kind: 'chart', turn: 1, slot: 1 },
        ],
        [1, 2],
    );
    const cards = await shareChartData(
        backend((n) => Response.json(slotBody(n === 1 ? '2021' : '2022'))),
        share,
    );

    // A card the share saved no title for is summarised by its own title,
    // as it stands.
    assert.deepEqual(
        cards.map(({ id, title, csvHref, window }) => [id, title, csvHref, window.start]),
        [
            ['first', WIDGET_TITLE, pinnedCsv(1), '2021'],
            ['second', WIDGET_TITLE, pinnedCsv(2), '2022'],
        ],
    );
});

test('a card not read by the deadline is left out and logged, and the others stand', async (t) => {
    const warn = t.mock.method(console, 'warn', () => {});
    let pending: Promise<unknown> | undefined;
    const share = record(
        'canvas',
        'snapshot',
        [
            { id: 'quick', kind: 'chart', turn: 1, slot: 0 },
            { id: 'slow', kind: 'chart', turn: 1, slot: 1 },
        ],
        [1, 2],
    );
    const cards = await shareChartData(
        backend(async (n) => {
            if (n === 2) {
                await new Promise((resolve) => setTimeout(resolve, 60));
            }

            return Response.json(slotBody('2023'));
        }),
        share,
        {
            deadlineMs: 20,
            waitUntil: (read) => {
                pending = read;
            },
        },
    );

    assert.deepEqual(
        cards.map(({ id }) => id),
        ['quick'],
    );
    assert.deepEqual(
        warn.mock.calls.map(({ arguments: args }) => args),
        [['share_chart_data_unavailable', { share: SHARE, card: 'slow', code: 'page_deadline' }]],
    );
    await pending;
});

// A live share's page waits the Library's 1.5 s for the section; a
// snapshot's waits the 4 s its own cards take.
for (const [mode, answerAt, shown] of [
    ['live', 1_600, []],
    ['live', 1_400, ['health']],
    ['snapshot', 3_900, ['health']],
] as const) {
    test(`a ${mode} share's section with a slot answering at ${answerAt} ms shows ${shown.length} cards`, async (t) => {
        t.mock.timers.enable({ apis: ['setTimeout'] });
        t.mock.method(console, 'warn', () => {});

        let answer: (response: Response) => void = () => {};
        const cards = shareChartData(
            backend(() => new Promise((resolve) => (answer = resolve))),
            cardShare(mode),
        );

        await new Promise((resolve) => setImmediate(resolve));
        t.mock.timers.tick(answerAt);
        answer(Response.json(slotBody('2023')));

        assert.deepEqual(
            (await cards).map(({ id }) => id),
            shown,
        );
    });
}

test("a card whose read names no frame is logged under the share page's name", async (t) => {
    const warn = t.mock.method(console, 'warn', () => {});

    assert.deepEqual(
        await shareChartData(
            backend(() => Response.json({ ...slotBody('2023'), frame: null })),
            cardShare('live'),
        ),
        [],
    );
    assert.deepEqual(
        warn.mock.calls.map(({ arguments: args }) => args),
        [['share_slot_unframed', { share: SHARE, slot: 2 }]],
    );
});

test('a fault outside the slot reads leaves the section empty and is logged', async (t) => {
    const error = t.mock.method(console, 'error', () => {});
    const share = Object.defineProperty(cardShare('live'), 'payload', {
        get: () => {
            throw new TypeError('payload unreadable');
        },
    });

    assert.deepEqual(
        await shareChartData(
            backend(() => Response.json(slotBody('2023'))),
            share,
        ),
        [],
    );
    assert.deepEqual(
        error.mock.calls.map(({ arguments: [event, fields] }) => [event, fields?.share]),
        [['share_chart_data_failed', SHARE]],
    );
});

test("a new share's warm read fills the cache its page's section reads", async () => {
    const share = cardShare('live');

    await warmShareChartData(
        backend(() => Response.json(slotBody('2023')), share),
        SHARE,
    );

    // Every slot read now fails, so the rows can only come from the cache.
    const cards = await shareChartData(
        backend(() => Response.json({ code: 'service_unavailable' }, { status: 503 })),
        share,
    );

    assert.deepEqual(
        cards.map(({ rows }) => rows),
        [rowsIn('2023')],
    );
});

test('a warm read that fails resolves and is logged', async (t) => {
    const error = t.mock.method(console, 'error', () => {});
    const failing: SharesBackend = {
        base: 'https://apis.example',
        nameCaller: () => {},
        fetch: () => Promise.reject(new TypeError('fetch failed')),
    };

    assert.equal(await warmShareChartData(failing, SHARE), undefined);
    assert.deepEqual(
        error.mock.calls.map(({ arguments: [event, fields] }) => [event, fields?.share]),
        [['share_chart_data_warm_failed', SHARE]],
    );
});

const ORIGIN = 'https://dev.example';

// A request for the CSV route on `ORIGIN` with `query`, and `headers`.
const csvRequest = (query: string, headers: Record<string, string> = {}) =>
    new Request(`${ORIGIN}/s/${SHARE}/data.csv?${query}`, { headers });

// The CSV route on a dfo-apis whose slot data route answers `file`, and the
// slot data queries it was sent.
const csvBackend = (file: () => Response) => {
    const queries: string[] = [];
    const shares: SharesBackend = {
        base: 'https://apis.example',
        nameCaller: () => {},
        fetch: async (input) => {
            const url = new URL(String(input));

            assert.equal(url.pathname, `${SHARE_PATH}/slots/2/data`);
            queries.push(url.search);

            return file();
        },
    };

    return { deps: { shares }, queries };
};

const csvFile = () =>
    new Response('country,period,value\r\nKenya,2023,91.127\r\n', {
        headers: {
            'content-type': 'text/csv; charset=utf-8',
            'content-disposition': 'attachment; filename="health.csv"',
        },
    });

const frameQuery = new URLSearchParams(DATASET_FRAME).toString();

for (const [label, query, upstream] of [
    ["the slot's current frame", 'slot=2', '?format=csv&bundle=false'],
    ['the frame the link names', `slot=2&${frameQuery}`, `?format=csv&bundle=false&${frameQuery}`],
] as const) {
    test(`the CSV alias serves the unbundled CSV on ${label} and cites the share page`, async () => {
        const { deps, queries } = csvBackend(csvFile);
        const response = await shareCsvResponse(deps, SHARE, csvRequest(query));

        assert.equal(response.status, 200);
        assert.deepEqual(
            Object.fromEntries(
                ['content-type', 'content-disposition', 'cache-control', 'link'].map((name) => [
                    name,
                    response.headers.get(name),
                ]),
            ),
            {
                'content-type': 'text/csv; charset=utf-8',
                'content-disposition': 'attachment; filename="health.csv"',
                'cache-control': 'no-store',
                link: `<${ORIGIN}/s/${SHARE}>; rel="cite-as"`,
            },
        );
        assert.equal(await response.text(), 'country,period,value\r\nKenya,2023,91.127\r\n');
        assert.deepEqual(queries, [upstream]);
    });
}

test('the CSV alias cites the share page on the host Cloudflare forwarded', async () => {
    const { deps } = csvBackend(csvFile);
    const response = await shareCsvResponse(
        deps,
        SHARE,
        new Request(`http://10.0.0.7:8080/s/${SHARE}/data.csv?slot=2`, {
            headers: {
                host: '10.0.0.7:8080',
                'x-forwarded-host': 'developmentfinance.org',
                'x-forwarded-proto': 'https',
            },
        }),
    );

    assert.equal(
        response.headers.get('link'),
        `<https://developmentfinance.org/s/${SHARE}>; rel="cite-as"`,
    );
});

for (const query of [
    '',
    'slot=0',
    'slot=two',
    `slot=2&spec_id=${DATASET_FRAME.spec_id}`,
    `slot=2&content_version=${DATASET_FRAME.content_version}`,
]) {
    test(`the CSV alias refuses "${query}" with 400 and reads nothing`, async () => {
        const { deps, queries } = csvBackend(() => new Response('unused'));
        const response = await shareCsvResponse(deps, SHARE, csvRequest(query));

        assert.deepEqual(
            [response.status, (await response.json()).code, queries],
            [400, 'request_invalid', []],
        );
    });
}

for (const [query, status, code] of [
    ['slot=2', 404, 'not_found'],
    [`slot=2&${frameQuery}`, 404, 'frame_not_served'],
    [`slot=2&${frameQuery}`, 410, 'frame_expired'],
] as const) {
    test(`the CSV alias passes dfo-apis' ${status} ${code} through without a Link header`, async () => {
        const { deps } = csvBackend(() => Response.json({ code, retryable: false }, { status }));
        const response = await shareCsvResponse(deps, SHARE, csvRequest(query));

        assert.deepEqual(
            [response.status, (await response.json()).code, response.headers.get('link')],
            [status, code, null],
        );
    });
}

// The embed fallback route for share `share` on a dfo-apis whose slots
// answer `slot(n)`.
const fallbackOf = async (share: ShareRecord, slot: (n: number) => Response) => {
    const response = await embedFallbackResponse({ backend: backend(slot, share) }, SHARE);

    return { status: response.status, body: await response.json() };
};

const DATA_LINK = { label: 'Data and sources', href: `/s/${SHARE}` };
const CSV_LINK = { label: 'CSV', href: `/s/${SHARE}/data.csv?slot=2` };
const SOURCE_LINE = 'Source: World Development Indicators (CC BY 4.0).';

for (const [label, kind, slot, body] of [
    [
        "a card share's fallback carries its lead, its source and links to its page and CSV",
        'chart',
        () => Response.json(slotBody('2023')),
        { lines: [LEAD, SOURCE_LINE], links: [DATA_LINK, CSV_LINK] },
    ],
    [
        "a key number's fallback carries its lead, its source and links to its page and CSV",
        'key_number',
        () => Response.json(slotBody('2023', keyNumber('2023'))),
        { lines: [LEAD, SOURCE_LINE], links: [DATA_LINK, CSV_LINK] },
    ],
    [
        'a card whose read fails gives the links alone',
        'chart',
        () => Response.json({ code: 'service_unavailable' }, { status: 503 }),
        { lines: [], links: [DATA_LINK, CSV_LINK] },
    ],
] as const) {
    test(label, async (t) => {
        t.mock.method(console, 'warn', () => {});
        t.mock.method(console, 'error', () => {});

        assert.deepEqual(await fallbackOf(cardShare('live', kind), slot), {
            status: 200,
            body,
        });
    });
}

test("a canvas share's fallback has one source line for all its cards and no sentence", async () => {
    const share = record(
        'canvas',
        'live',
        [
            { id: 'first', kind: 'chart', turn: 1, slot: 0 },
            { id: 'second', kind: 'chart', turn: 1, slot: 1 },
        ],
        [1, 2],
    );

    assert.deepEqual(await fallbackOf(share, () => Response.json(slotBody('2023'))), {
        status: 200,
        body: { lines: [SOURCE_LINE], links: [DATA_LINK] },
    });
});

test('the embed fallback of an unknown share or a search share is 404', async () => {
    const unknown: SharesBackend = {
        base: 'https://apis.example',
        nameCaller: () => {},
        fetch: async () => Response.json({ code: 'not_found' }, { status: 404 }),
    };
    const search = record('search', 'snapshot', [], []);
    const answers = await Promise.all([
        embedFallbackResponse({ backend: unknown }, SHARE),
        embedFallbackResponse({ backend: backend(() => new Response(), search) }, SHARE),
    ]);

    assert.deepEqual(
        answers.map(({ status }) => status),
        [404, 404],
    );
});
