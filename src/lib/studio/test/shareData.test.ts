import assert from 'node:assert/strict';
import test, { beforeEach } from 'node:test';

// Before shareData.ts, which loads next/cache.
import { nextCache } from '../../test/nextCacheStub.ts';
import type { ShareRecord, SharesBackend } from '../../chat/apisShares.ts';
import { shareChartData, shareCsvResponse } from '../shareData.ts';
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

// dfo-apis' read of a slot whose bar chart plots `countries` in `period`.
const slotBody = (period: string) => {
    const body = slotRead('cmp_test', 2, DATASET_FRAME);

    return {
        ...body,
        resolved_payload: {
            ...body.resolved_payload,
            component: {
                ...describedChart.component,
                type: 'bar_chart',
                category_axis: { mode: 'entity', category_dimension: 'country', period },
                series: countries.map(({ label, value }) => ({
                    label,
                    unit: 'USD',
                    points: [{ period, value }],
                })),
            },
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

// dfo-apis, answering slot `n` with `slot(n)` and refusing a read of the
// share itself, which the section must not make.
const backend = (slot: (n: number) => Response | Promise<Response>): SharesBackend => ({
    base: 'https://apis.example',
    nameCaller: () => {},
    fetch: async (input) => {
        const { pathname } = new URL(String(input));
        const [, n] = new RegExp(`^${SHARE_PATH}/slots/(\\d+)$`).exec(pathname) ?? [];

        assert.ok(n, `unexpected read ${pathname}`);

        return slot(Number(n));
    },
});

beforeEach(nextCache.clear);

for (const mode of ['live', 'snapshot'] as const) {
    test(`a ${mode} card share's section shows its card's current table, lead, sources and slot CSV`, async () => {
        const share = record(
            'card',
            mode,
            [{ id: 'health', kind: 'chart', turn: 1, slot: 1 }],
            [2],
        );
        const cards = await shareChartData(
            backend(() => Response.json(slotBody('2023'))),
            share,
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
                    csvHref: `/s/${SHARE}/data.csv?slot=2`,
                    rows: rowsIn('2023'),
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
            ['first', WIDGET_TITLE, `/s/${SHARE}/data.csv?slot=1`, '2021'],
            ['second', WIDGET_TITLE, `/s/${SHARE}/data.csv?slot=2`, '2022'],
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

test('the section waits for a slot read as long as the snapshot cards do', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });

    let answer: (response: Response) => void = () => {};
    const share = record('card', 'live', [{ id: 'health', kind: 'chart', turn: 1, slot: 1 }], [2]);
    const cards = shareChartData(
        backend(() => new Promise((resolve) => (answer = resolve))),
        share,
    );

    // Past the Library's 1.5 s and short of the share page's 4 s.
    await new Promise((resolve) => setImmediate(resolve));
    t.mock.timers.tick(3_900);
    answer(Response.json(slotBody('2023')));

    assert.deepEqual(
        (await cards).map(({ id }) => id),
        ['health'],
    );
});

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

test("the CSV alias serves the slot's current unbundled CSV and cites the share page", async () => {
    const { deps, queries } = csvBackend(
        () =>
            new Response('country,period,value\r\nKenya,2023,91.127\r\n', {
                headers: {
                    'content-type': 'text/csv; charset=utf-8',
                    'content-disposition': 'attachment; filename="health.csv"',
                },
            }),
    );
    const response = await shareCsvResponse(deps, SHARE, new URLSearchParams('slot=2'));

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
            link: `<https://developmentfinance.org/s/${SHARE}>; rel="cite-as"`,
        },
    );
    assert.equal(await response.text(), 'country,period,value\r\nKenya,2023,91.127\r\n');
    assert.deepEqual(queries, ['?format=csv&bundle=false']);
});

for (const query of ['', 'slot=0', 'slot=two']) {
    test(`the CSV alias refuses "${query}" with 400 and reads nothing`, async () => {
        const { deps, queries } = csvBackend(() => new Response('unused'));
        const response = await shareCsvResponse(deps, SHARE, new URLSearchParams(query));

        assert.deepEqual(
            [response.status, (await response.json()).code, queries],
            [400, 'request_invalid', []],
        );
    });
}

test('the CSV alias is 404 for a share taken down after its section was cached', async () => {
    const share = record('card', 'live', [{ id: 'health', kind: 'chart', turn: 1, slot: 1 }], [2]);

    assert.equal(
        (
            await shareChartData(
                backend(() => Response.json(slotBody('2023'))),
                share,
            )
        ).length,
        1,
    );

    const { deps } = csvBackend(() =>
        Response.json({ code: 'not_found', retryable: false }, { status: 404 }),
    );
    const response = await shareCsvResponse(deps, SHARE, new URLSearchParams('slot=2'));

    assert.deepEqual(
        [response.status, (await response.json()).code, response.headers.get('link')],
        [404, 'not_found', null],
    );
});
