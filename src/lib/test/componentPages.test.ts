import assert from 'node:assert/strict';
import test from 'node:test';

import { createApisFetch } from '../apisAuth.ts';
import {
    type Component,
    componentOf,
    componentRecordOf,
    mutatePage,
    ownPages,
    readComponent,
    resolveComponentAlias,
} from '../components/client.ts';
import { componentEmbedText } from '../components/embedText.ts';
import { sharedComponentBundleHref, sharedComponentCsvHref } from '../components/paths.ts';
import { limitsText } from '../components/pageLimits.ts';
import { readRefusedCards, refusedCardsText } from '../components/refusedCards.ts';
import { readSharedBundle } from '../components/shareDrawing.ts';
import { everyCardWithdrawn, readSharedComponent } from '../components/shareChart.ts';
import { componentShareCsv } from '../components/shareCsv.ts';
import { SPAN_DEFAULT } from '../../components/organisms/Studio/canvas/layout.ts';
import { faceCaveatsOf } from '../studio/liveCards.ts';
import { tableUnit } from '../studio/tableFit.ts';
import { LIVE_CARD_TITLE } from '../chat/sharePayload.ts';
import { componentPageDraft, createComponentShare } from '../components/sharePages.ts';
import {
    CACHE,
    codedPageJson,
    COMPONENT_BASE,
    componentJson,
    datasetRef,
    problemReply,
} from './contractBodies.ts';
import { contractExempt } from './contractReplies.ts';
import { lineDrawing } from './lineDrawing.ts';

const APIS = 'https://apis.example.org';
const ID = 'comp_00000000000000000000000001';
const ITEM = 'comp_00000000000000000000000002';
const LAST = 'comp_00000000000000000000000003';
const NOTE = 'comp_00000000000000000000000004';
const LEGACY = 'Abcd1234';
const SOURCE = { dataset: datasetRef('spec_00000000000000000000000000000061') };
/** One frame row of `stat_var` `sv`, and the CSV a slot of such rows serves. */
const row = (value: number | null, time_period = '2020') => ({
    stat_var: 'sv',
    stat_var_label: 'Aid',
    time_period,
    value,
});
const rowsCsv = (value: number) =>
    `stat_var,stat_var_label,time_period,value\r\nsv,Aid,2020,${value}\r\n`;
/** The members every component shares; only a page carries `live`. */
const COMPONENT = { ...COMPONENT_BASE, id: ID };
const PAYLOAD = { ...COMPONENT, kind: 'page', items: [ITEM], live: true };

test('a page says whether it is live, and one that does not is refused', () => {
    const note = { ...COMPONENT, id: ITEM, kind: 'note', text: 'Notes', live: undefined };

    for (const live of [true, false]) {
        const page = componentOf({ ...PAYLOAD, items: [note], live });

        assert.equal(page?.live, live);
        assert.equal((page?.items[0] as { live: unknown }).live, null);
    }

    assert.equal(componentOf({ ...PAYLOAD, items: [note], live: undefined }), null);
});

test('a component page reads ordered items, version history, and only its checked local links', () => {
    const page = componentOf({
        ...PAYLOAD,
        items: [
            {
                ...COMPONENT,
                id: ITEM,
                kind: 'line',
                items: undefined,
                drawn_on: {
                    version: 'cv_00000000000000000000000000006131',
                    since: '2026-12-17T01:00:00Z',
                },
                history: [
                    {
                        version: 'cv_00000000000000000000000000006131',
                        since: '2026-12-17T01:00:00Z',
                    },
                ],
                source: SOURCE,
                payload: {
                    rows: [
                        row(3),
                        null,
                        { value: 4 },
                        { ...row(4), stat_var_label: 7 },
                        { stat_var: 'sv', time_period: '2020', value: 5 },
                    ],
                },
                links: {
                    rows: `/v2/components/${ITEM}?format=csv`,
                    image: 'https://other.invalid/image',
                    version_data:
                        '/v2/datasets/spec_00000000000000000000000000000061/versions/cv_00000000000000000000000000006131/data?format=csv',
                },
            },
        ],
    });

    assert.equal(page?.id, ID);
    const item = page?.items[0];
    assert.ok(item && typeof item !== 'string');
    assert.equal(item.since, '2026-12-17T01:00:00Z');
    assert.equal(item.history[0]?.version, 'cv_00000000000000000000000000006131');
    assert.equal(item.dataset, 'spec_00000000000000000000000000000061');
    assert.deepEqual(item.rows, [row(3), { stat_var: 'sv', time_period: '2020', value: 5 }]);
    assert.equal(item.droppedRows, 3);
    assert.equal(
        item.versionDataHref,
        '/v2/datasets/spec_00000000000000000000000000000061/versions/cv_00000000000000000000000000006131/data?format=csv',
    );
    assert.equal(item.chart, null);
    assert.equal(item.imageHref, null);
    assert.equal(item.rowsHref, `/v2/components/${ITEM}?format=csv`);
});

test('the record of a component names the kind, the mode and the frame of each data card it shows', () => {
    const card = (id: string, version: string | null, kind = 'line') => ({
        ...COMPONENT,
        id,
        kind,
        source: SOURCE,
        ...(version && { drawn_on: { version } }),
    });
    const recordOf = (body: object) => {
        const component = componentOf(body);

        assert.ok(component);

        const { kind, mode, slots } = componentRecordOf(component);

        return [kind, mode, slots.map(({ slot, card }) => [slot, card?.frame])];
    };
    const frame = { spec_id: SOURCE.dataset.id, content_version: CV_1 };
    const items = [
        ITEM,
        card(LAST, CV_1),
        { ...COMPONENT, id: ITEM, kind: 'note', text: 'Notes' },
        card(ITEM, null, 'table'),
    ];

    assert.deepEqual(recordOf({ ...PAYLOAD, items, live: false }), [
        'canvas',
        'snapshot',
        [
            [2, frame],
            [4, null],
        ],
    ]);
    assert.deepEqual(recordOf(card(ITEM, CV_1)), ['card', 'live', [[1, frame]]]);
    assert.deepEqual(recordOf({ ...card(ITEM, CV_1), source: { ...SOURCE, version: CV_1 } }), [
        'card',
        'snapshot',
        [[1, frame]],
    ]);
});

const CV_1 = 'cv_00000000000000000000000000000001';
const CV_2 = 'cv_00000000000000000000000000000002';

/** A page's line card on `version`: live, refreshed onto it, or fixed to it. */
const lineItem = (id: string, version: string, live: boolean) => ({
    ...COMPONENT,
    id,
    kind: 'line',
    select: { intent: {} },
    source: { ...SOURCE, ...(live ? {} : { version }) },
    drawn_on: { version, ...(live ? { since: COMPONENT.created_at } : {}) },
    payload: { rows: [row(212.4)] },
});

/** A line card with its drawing, whose one value is 212.4 in 2020. */
const drawnItem = (id: string, version = CV_1, live = false) => ({
    ...lineItem(id, version, live),
    payload: { rows: [row(212.4)], chart: lineDrawing(id, { revision: 1, version }) },
});

const drawingJson = (body: unknown): Response =>
    componentJson(body, { headers: { 'cache-control': CACHE.noStore } });

const DRAWING = `/internal/presentation/components/${ID}/drawing?expand=items`;

/** A backend answering each drawing read by `answer`, with the paths read. */
const drawingBackend = (answer: (url: URL) => Response | Promise<Response>) => {
    const calls: { path: string; authorization: string | null }[] = [];

    return {
        calls,
        backend: {
            base: APIS,
            fetch: async (target: string | URL | Request, init?: RequestInit) => {
                const url = new URL(String(target));

                calls.push({
                    path: url.pathname + url.search,
                    authorization: new Headers(init?.headers).get('authorization'),
                });

                return answer(url);
            },
        },
    };
};

/** The page of `items` as `readSharedComponent` reads it, each problem at its place. */
const readPage = async (
    items: unknown[],
    problems?: { pointer: string; code: string; action: string }[],
): Promise<Component> => {
    const { backend } = drawingBackend(() => drawingJson({ ...PAYLOAD, items, problems }));
    const page = await readSharedComponent(backend, backend, ID);

    assert.ok(page && page !== 'withdrawn');

    return page;
};

const itemOf = (page: Component, place = 0): Component => {
    const item = page.items[place];

    assert.ok(item && typeof item !== 'string');

    return item;
};

test('a page and the charts of its cards come from one first-party read', async (t) => {
    const errors = t.mock.method(console, 'error', () => {});
    const note = { ...COMPONENT, id: NOTE, kind: 'note', text: 'Notes' };
    const { backend, calls } = drawingBackend(() =>
        drawingJson({
            ...PAYLOAD,
            items: [drawnItem(ITEM, CV_1), note, drawnItem(LAST, CV_2, true)],
            links: { image: `/v2/components/${ID}?format=png` },
        }),
    );
    const unused = { base: APIS, fetch: async () => assert.fail('a public read') };
    const page = await readSharedComponent(unused, backend, ID);

    assert.ok(page && page !== 'withdrawn');
    assert.deepEqual(
        calls.map(({ path }) => path),
        [DRAWING],
    );
    assert.equal(page.chart, null);
    assert.equal(itemOf(page, 1).chart, null);
    assert.equal(page.imageHref, `/v2/components/${ID}?format=png`);

    for (const [place, id] of [
        [0, ITEM],
        [2, LAST],
    ] as const) {
        const { chart } = itemOf(page, place);

        assert.ok(chart?.kind === 'chart');
        assert.equal(chart.id, id);
        assert.equal(chart.series[0]?.values[0], 212.4);
        assert.equal(chart.source, 'World Development Indicators');
    }

    assert.equal(errors.mock.callCount(), 0);
});

test('a page of one card is headed by it, unless its author gave it a title', async () => {
    const card = drawnItem(ITEM);
    const drawnBy = 'Gross disbursements to Nigeria for health, 2010 to 2024';
    const headed = async (title: string | undefined, items: object[]) => {
        const { backend } = drawingBackend(() => drawingJson({ ...PAYLOAD, title, items }));
        const page = await readSharedComponent(backend, backend, ID);

        return page && page !== 'withdrawn' && page.title;
    };

    for (const [title, items, expected] of [
        [LIVE_CARD_TITLE, [card], drawnBy],
        [undefined, [card], drawnBy],
        [LIVE_CARD_TITLE, [{ ...card, title: 'Its own' }], 'Its own'],
        ['A report', [card], 'A report'],
        [undefined, [card, drawnItem(LAST)], null],
    ] as const) {
        assert.equal(await headed(title, [...items]), expected, String(title));
    }
});

// How dfo-apis resolves a table and a key number over one value, by the kind of the card.
const RESOLVED = {
    table: {
        type: 'table',
        title: { text: 'Population', authorship: 'user' },
        columns: [
            { key: 'recipient', label: 'Recipient' },
            { key: 'period', label: 'Period' },
            { key: 'value', label: 'Value' },
        ],
        rows: [
            {
                series_id: 's_1',
                dimensions: { recipient: 'Kenya' },
                period: '2023',
                source_ref: 'src_wdi',
                unit: 'Person',
                value: 55339003,
            },
        ],
    },
    key_number: {
        type: 'stat_card',
        title: { text: 'Population of Kenya', authorship: 'user' },
        value: 55339003,
        label: 'Kenya',
        period: '2023',
        unit: 'Person',
    },
} as const;

/** The drawn card ITEM, with the component of a table or key number in its drawing. */
const drawnAs = (kind: 'line' | keyof typeof RESOLVED) => {
    const card = drawnItem(ITEM);
    const chart = card.payload.chart as unknown as {
        resolved_payload: Record<string, unknown> & { provenance: { warnings: object[] } };
        fact_summary: Record<string, unknown>;
    };

    if (kind !== 'line') chart.resolved_payload.component = RESOLVED[kind];
    chart.fact_summary.unit = 'Person';

    return { ...card, kind, payload: { ...card.payload, chart } };
};

const isComplete = (page: Component): boolean =>
    componentEmbedText(page, 'https://site.test/s/x').complete;

test('a chart, a table and a key number draw as Studio cards, with their unit and source', async (t) => {
    const errors = t.mock.method(console, 'error', () => {});

    for (const kind of ['line', 'table', 'key_number'] as const) {
        const page = await readPage([drawnAs(kind)]);
        const { chart } = itemOf(page);

        assert.equal(chart?.kind, kind === 'line' ? 'chart' : kind);
        assert.equal(chart.source, 'World Development Indicators');
        // The unit that heads a table's values.
        assert.equal(tableUnit(chart), 'Person');

        const text = componentEmbedText(page, 'https://site.test/s/x');

        assert.equal(text.complete, true);
        assert.ok(text.lines.some((line) => line.includes('World Development Indicators')));
    }

    assert.equal(errors.mock.callCount(), 0);
});

test('a drawn card states each warning of its version once, a gap in the words of its drawing', async (t) => {
    t.mock.method(console, 'error', () => {});

    const warnings = ['official_donors_read', 'reporters_summed', 'empty_result'].map((code) => ({
        code,
        severity: 'warn',
        detail: `The ${code} text.`,
    }));
    const card = { ...drawnAs('line'), warnings };

    // The drawing words a gap with the names of its places. One with no text shows nowhere on it.
    card.payload.chart.resolved_payload.provenance.warnings = [
        {
            code: 'official_donors_read',
            kind: 'coverage_gap',
            detail: 'Official donors only: Kenya.',
        },
        { code: 'reporters_summed', kind: 'comparability_break', detail: 'Reporters overlap.' },
        { code: 'empty_result', kind: 'coverage_gap', detail: ' ' },
    ];

    assert.deepEqual(faceCaveatsOf(itemOf(await readPage([card])).chart?.info), [
        'Official donors only: Kenya.',
        'The reporters_summed text.',
        'The empty_result text.',
    ]);
    // With no card drawn, the component's own list is the only place that states them.
    assert.deepEqual(
        itemOf(await readPage([{ ...lineItem(ITEM, CV_1, false), warnings }])).warnings,
        warnings,
    );
});

test('a card whose rows were chosen without an intent keeps them, and logs nothing', async (t) => {
    const errors = t.mock.method(console, 'error', () => {});

    for (const kind of ['line', 'table', 'key_number']) {
        for (const select of [{ limit: 1 }, undefined]) {
            const page = await readPage([{ ...lineItem(ITEM, CV_1, false), kind, select }]);

            assert.equal(itemOf(page).chart, null);
            assert.equal(itemOf(page).rows.length, 1);
            // Nothing is left to read, so the dialog does not ask again.
            assert.equal(isComplete(page), true);
        }
    }

    assert.equal(errors.mock.callCount(), 0);
});

test('a card with no drawing, or that of another card or revision, keeps its rows and logs once', async (t) => {
    const errors = t.mock.method(console, 'error', () => {});
    const card = lineItem(ITEM, CV_1, false);

    for (const chart of [
        undefined,
        lineDrawing(LAST, { revision: 1, version: CV_1 }),
        lineDrawing(ITEM, { revision: 2, version: CV_1 }),
    ]) {
        const page = await readPage([
            { ...card, payload: { ...card.payload, ...(chart && { chart }) } },
            drawnItem(LAST),
        ]);

        assert.equal(itemOf(page).chart, null);
        assert.equal(itemOf(page).rows.length, 1);
        assert.ok(itemOf(page, 1).chart);
        assert.equal(isComplete(page), false);
        assert.deepEqual(
            errors.mock.calls.map((call) => call.arguments[1]),
            [{ component: ITEM, status: undefined, code: 'backend_invalid' }],
        );
        errors.mock.resetCalls();
    }
});

test('a page is withdrawn with every data card it shows, and a fault that may pass is logged', async (t) => {
    const errors = t.mock.method(console, 'error', () => {});
    const note = { ...COMPONENT, id: NOTE, kind: 'note', text: 'Notes' };

    for (const [label, items, codes, withdrawn, faults] of [
        ['withdrawn', [ITEM], ['component_withdrawn'], true, 0],
        ['its data withdrawn', [ITEM, note], ['version_withdrawn'], true, 0],
        ['its data replaced', [ITEM], ['version_replaced'], true, 0],
        ['a card stands', [ITEM, drawnItem(LAST)], ['version_withdrawn'], false, 0],
        ['past its keeping', [ITEM, LAST], ['version_withdrawn', 'version_expired'], false, 0],
        ['missing', [ITEM], ['not_found'], false, 0],
        ['too large', [ITEM], ['select_limit_exceeded'], false, 0],
        ['a fault', [ITEM, LAST], ['version_withdrawn', 'service_unavailable'], false, 1],
        ['only notes', [note], [], false, 0],
    ] as const) {
        const page = await readPage(
            [...items],
            codes.map((code, at) => ({
                pointer: `/items/${at}`,
                code,
                action: code === 'service_unavailable' ? 'retry' : 'stop',
            })),
        );

        assert.equal(everyCardWithdrawn(page), withdrawn, label);
        assert.equal(errors.mock.callCount(), faults, label);
        // The dialog asks again only for what may be there next time.
        assert.equal(isComplete(page), faults === 0, label);
        errors.mock.resetCalls();
    }
});

test('a refused component is withdrawn, missing or a failure, and one too large keeps its rows', async () => {
    const read = (reply: () => Response) => {
        const { backend } = drawingBackend((url) =>
            url.pathname.endsWith('/drawing') ? reply() : componentJson(lineItem(ID, CV_1, false)),
        );

        return readSharedComponent(backend, backend, ID);
    };

    for (const code of ['component_withdrawn', 'version_withdrawn', 'version_replaced']) {
        assert.equal(await read(() => problemReply(410, code)), 'withdrawn', code);
    }

    assert.equal(await read(() => problemReply(410, 'version_expired')), null);
    assert.equal(await read(() => problemReply(404, 'not_found')), null);
    await assert.rejects(
        read(() => problemReply(503, 'service_unavailable')),
        { status: 503 },
    );

    const large = await read(() => problemReply(422, 'select_limit_exceeded'));

    assert.ok(large && large !== 'withdrawn');
    assert.deepEqual([large.chart, large.rows.length], [null, 1]);

    // The first-party fetch refuses a redirect and a call it has no proof for.
    for (const [env, code] of [
        [{ LIVE_REFRESH_PRINCIPAL: 'refresh-secret' }, 'redirect_refused'],
        [{}, 'proof_unset'],
    ] as const) {
        const send = createApisFetch({
            env: { SEARCH_API_BASE: APIS, ...env },
            fetchImpl: async () =>
                new Response(null, {
                    status: 308,
                    headers: { location: '/x', 'cache-control': CACHE.noStore },
                }),
        });
        const backend = {
            base: APIS,
            fetch: ((input: string | URL, init?: RequestInit) =>
                send(input, init, 'firstParty')) as typeof fetch,
        };

        await assert.rejects(readSharedComponent(backend, backend, ID), { code });
    }
});

test('make-fixed reads one strong validator before sending one fix', async () => {
    const requests: { url: string; method: string; headers: Headers; body: RequestInit['body'] }[] =
        [];
    const fetchImpl: typeof fetch = async (input, init) => {
        requests.push({
            url: String(input),
            method: init?.method ?? 'GET',
            headers: new Headers(init?.headers),
            body: init?.body,
        });
        assert.equal(init?.redirect, 'manual');

        return componentJson(PAYLOAD, {
            headers: {
                etag: '"7374726f6e67"',
                ...(init?.method === 'POST' && { 'cache-control': CACHE.componentWrite }),
            },
        });
    };

    assert.equal(
        await mutatePage({ base: APIS, fetch: fetchImpl }, ID, 'owner-token', 'snapshot'),
        true,
    );
    assert.deepEqual(
        requests.map(({ url, method }) => [url, method]),
        [
            [`${APIS}/v2/components/${ID}`, 'GET'],
            [`${APIS}/v2/components/${ID}/fix`, 'POST'],
        ],
    );
    assert.equal(requests[0]?.headers.get('accept-encoding'), 'identity');
    assert.equal(requests[1]?.headers.get('authorization'), 'Bearer owner-token');
    assert.equal(requests[1]?.headers.get('if-match'), '"7374726f6e67"');
    assert.equal(requests[1]?.headers.get('content-type'), 'application/json');
    assert.equal(requests[1]?.body, '{"require_snapshot":true}');
});

test("the owner's pages are read from their listing until each one sought is found", async () => {
    const urls: string[] = [];
    const page = { ...PAYLOAD, kind: 'page', live: true, items: [], share_code: 'Ab3dEf7h' };
    const other = (n: number) => ({ ...page, id: `${ID.slice(0, -1)}${n}` });
    const pages = [
        { items: [other(1), { ...other(2), published: false }], next_page_token: 'more' },
        { items: [other(3)], next_page_token: 'rest' },
    ];
    const found = await ownPages(
        {
            base: APIS,
            fetch: async (input, init) => {
                urls.push(String(input));
                assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer owner-token');

                return componentJson(pages[urls.length - 1]);
            },
        },
        [other(2).id, other(3).id],
        'owner-token',
    );

    assert.deepEqual(
        found.map(({ id, shareCode, live }) => [id, shareCode, live]),
        [[other(3).id, 'Ab3dEf7h', true]],
    );
    assert.deepEqual(urls, [
        `${APIS}/v2/components?owner=me&page_size=500`,
        `${APIS}/v2/components?owner=me&page_size=500&page_token=more`,
    ]);
});

test('a component alias accepts only its same-origin canonical 308', async () => {
    let location = `/v2/components/${ID}`;
    const backend = {
        base: APIS,
        fetch: async (_input: unknown, init?: RequestInit) => {
            assert.equal(init?.redirect, 'manual');
            return new Response(null, {
                status: 308,
                headers: { location, 'cache-control': CACHE.noStore },
            });
        },
    };

    assert.deepEqual(await resolveComponentAlias(backend, LEGACY), { id: ID });
    location += '?revision=3';
    assert.deepEqual(await resolveComponentAlias(backend, LEGACY, { revision: 9 }), {
        id: ID,
        revision: 3,
    });
    location = `https://outside.invalid/v2/components/${ID}`;
    assert.equal(await resolveComponentAlias(backend, LEGACY), null);
});

test('a native page carries its data items and notes, with conversations kept on their existing path', () => {
    const input = {
        latest: true,
        title: 'A page',
        cards: [{ component_id: ITEM, revision: 1 }],
        payload: {
            widgets: [
                { id: 'notes', kind: 'text', body: 'Notes' },
                { id: 'chart', kind: 'chart', chartType: 'line', slot: 0 },
            ],
        },
    };

    assert.deepEqual(componentPageDraft({ ...input, kind: 'canvas' }), {
        title: 'A page',
        items: [
            { kind: 'note', on: 'notes', text: 'Notes' },
            { from: ITEM, revision: 1, on: 'chart', view: 'line' },
        ],
    });
    assert.equal(componentPageDraft({ ...input, kind: 'conversation' }), null);
});

/** A backend that answers a create by `create` and takes no read, with the bodies and keys of the
 *  creates. */
const shareBackend = (create: () => Response = () => componentJson(PAYLOAD, { status: 201 })) => {
    const creates: { key: string | null; body: Record<string, unknown> }[] = [];

    return {
        creates,
        backend: {
            base: APIS,
            fetch: async (_: string | URL | Request, init?: RequestInit) => {
                const headers = new Headers(init?.headers);

                assert.equal(headers.get('authorization'), 'Bearer owner');
                assert.equal(init?.method, 'POST');

                creates.push({
                    key: headers.get('idempotency-key'),
                    body: JSON.parse(String(init.body)),
                });

                return create();
            },
        },
    };
};

/** A share of a line chart ITEM and a text card, with `extra` in its payload. */
const shareOf = (latest: boolean, extra: object = {}) => ({
    kind: 'canvas' as const,
    title: 'Share',
    latest,
    cards: [{ component_id: ITEM, revision: 3 }],
    payload: {
        widgets: [{ id: 'chart', kind: 'chart', chartType: 'line', slot: 0 }],
        textCards: [{ id: 'context', kind: 'text', title: 'Context', body: 'Notes' }],
        order: [['context'], ['chart']],
        ...extra,
    },
});

test('a share is one create of its cards in canvas order, each with the note of its owner', async () => {
    const note = { kind: 'note', title: 'Context', text: 'Notes' };
    const shown = { from: ITEM, revision: 3, view: 'line' };

    for (const [label, share, items] of [
        ['live', shareOf(true), [note, { ...shown, live: true }]],
        [
            'fixed',
            shareOf(false),
            [
                { ...note, saved: true },
                { ...shown, saved: true },
            ],
        ],
        [
            'live, with new words and another view',
            shareOf(true, {
                titles: { chart: 'My title' },
                notes: { chart: 'My note' },
                views: { chart: 'chart-table' },
            }),
            [note, { ...shown, title: 'My title', view: 'table', note: 'My note', live: true }],
        ],
    ] as const) {
        const { backend, creates } = shareBackend();

        assert.deepEqual(
            await createComponentShare(backend, share, 'owner', { action: 'one' }),
            { id: ID },
            label,
        );
        assert.deepEqual(
            creates.map(({ body }) => body),
            [{ kind: 'page', title: 'Share', items }],
            label,
        );
    }

    const { backend, creates } = shareBackend();
    const layout = {
        context: { col: 0, row: 0, w: 14, h: 7 },
        chart: { col: 0, row: 8, w: 30, h: 25 },
    };

    await createComponentShare(backend, shareOf(true, { layout }), 'owner', {
        action: 'one',
        listed: true,
    });
    assert.deepEqual(creates[0]?.body, {
        kind: 'page',
        title: 'Share',
        items: [note, { ...shown, live: true }],
        layout: [
            { place: 'new_line', width: 14, height: 7 },
            { place: 'new_line', width: 30, height: 25 },
        ],
        listed: true,
    });
});

test('a page draft lays its items out as the rows of the canvas, within the bounds of the API', () => {
    const ids = ['a', 'b', 'c', 'd', 'late'];
    const widgets = [
        { id: 'a', kind: 'table', slot: 0 },
        ...ids.slice(1).map((id) => ({ id, kind: 'text', title: id, body: id })),
    ];
    const rect = (col: number, row: number, w: number, h: number) => ({ col, row, w, h });
    const layout = {
        a: rect(17, 0, 16, 9),
        b: rect(0, 0, 16, 20),
        c: rect(17, 10, 16.4, 9.6),
        d: rect(0, 21, 140, 30_000),
    };
    const draftOf = (extra: object) => {
        const draft = componentPageDraft({
            kind: 'canvas',
            title: 'Aid',
            latest: true,
            cards: [{ component_id: ITEM, revision: 1 }],
            payload: { widgets, layout, ...extra },
        });

        assert.ok(draft && 'items' in draft);

        return [draft.items.map((item) => item.on), draft.layout];
    };
    const late = { place: 'new_line', width: SPAN_DEFAULT.text.w, height: SPAN_DEFAULT.text.h };
    const laid = [
        ['b', 'a', 'c', 'd', 'late'],
        [
            { place: 'new_line', width: 16, height: 20 },
            { place: 'beside', width: 16, height: 9 },
            { place: 'below', width: 16, height: 10 },
            { place: 'new_line', width: 100, height: 20_000 },
            late,
        ],
    ];

    // By the save's rows, and by its rects when it has none. A card neither places comes last.
    assert.deepEqual(draftOf({ order: [[['b'], ['a', 'c']], [['d']]] }), laid);
    assert.deepEqual(draftOf({}), laid);

    // A row wider than the author's canvas, which drew its last two cells on a second line.
    const wrapped = draftOf({
        order: [[['a'], ['b'], ['c', 'd'], ['late']]],
        layout: {
            a: rect(0, 0, 22, 9),
            b: rect(23, 0, 22, 9),
            c: rect(0, 10, 22, 9),
            d: rect(0, 20, 22, 9),
            late: rect(23, 10, 22, 9),
        },
    });

    assert.deepEqual(
        (wrapped[1] as { place: string }[]).map(({ place }) => place),
        ['new_line', 'beside', 'new_line', 'below', 'beside'],
    );

    // The shapes of a card, whoever chose them, and none that is no size.
    const [, shaped] = draftOf({
        order: ids.map((id) => [[id]]),
        ratios: { a: 9, b: 1.25 },
        pitches: { a: 0.1 },
        shownRows: { a: 5000, b: 12 },
        pads: { a: 2.4, b: -1 },
    });

    assert.deepEqual(shaped?.slice(0, 2), [
        {
            place: 'new_line',
            width: 16,
            height: 9,
            plot_ratio: 6,
            bar_pitch: 0.5,
            rows_shown: 2000,
            spare_height: 2,
        },
        {
            place: 'new_line',
            width: 16,
            height: 20,
            plot_ratio: 1.25,
            rows_shown: 12,
            spare_height: 0,
        },
    ]);
});

test('a page is laid out only when each of its items has a width', () => {
    const items = [
        { ...COMPONENT, id: ITEM, kind: 'note' },
        { ...COMPONENT, id: LAST, kind: 'note' },
    ];
    const size = { width: 20, height: 9 };
    const layoutOf = (layout?: unknown) => componentOf({ ...PAYLOAD, items, layout })?.layout;

    // A place the site does not know starts a line.
    assert.deepEqual(
        layoutOf([
            { place: 'new_line', ...size, plot_ratio: 1.5 },
            { place: 'above', width: 20, rows_shown: 'all', spare_height: 0 },
        ]),
        [
            { place: 'new_line', ...size, plot_ratio: 1.5 },
            { place: 'new_line', width: 20 },
        ],
    );

    for (const layout of [
        undefined,
        null,
        [{ place: 'new_line', ...size }],
        [
            { place: 'new_line', ...size },
            { place: 'below', height: 9 },
        ],
    ]) {
        assert.equal(layoutOf(layout), null);
    }
});

test('native shares reject omitted cards and what a page cannot hold before a write', async () => {
    const widgets = [{ id: 'chart', kind: 'chart', chartType: 'line', slot: 0 }];
    const base = {
        kind: 'canvas' as const,
        title: 'Saved canvas',
        cards: [{ component_id: ITEM, revision: 1 }],
        latest: false,
        payload: { widgets },
    };
    const invalid = [
        { ...base, cards: Array(25).fill(base.cards[0]) },
        { ...base, kind: 'card' as const, cards: [...base.cards, ...base.cards] },
        { ...base, payload: { widgets: [...widgets, { id: 'unslotted', kind: 'table' }] } },
        { ...base, payload: { widgets, theme: { font: 'other' } } },
        {
            ...base,
            payload: {
                widgets: [{ id: 'note', kind: 'text', body: 'x'.repeat(1001) }, ...widgets],
            },
        },
        {
            ...base,
            payload: {
                widgets: [
                    ...widgets,
                    { id: 'note', kind: 'text', title: 'x'.repeat(121), body: 'Later' },
                ],
            },
        },
    ];
    const backend = {
        base: APIS,
        fetch: async () => assert.fail('invalid canvas reached the API'),
    };
    for (const body of invalid) {
        await assert.rejects(createComponentShare(backend, body, 'token', { action: 'one' }), {
            code: 'unsupported_kind',
        });
    }
    // A refusal of the API's keeps whether a retry can outlive it.
    for (const [status, code, retryable] of [
        [429, 'rate_limited', true],
        [503, 'service_unavailable', true],
    ] as const) {
        await assert.rejects(
            createComponentShare(
                { base: APIS, fetch: async () => problemReply(status, code) },
                base,
                'token',
                { action: 'one' },
            ),
            { code, status, retryable },
        );
    }
    // The API refuses an empty title, so the page is sent without one.
    for (const title of ['', LIVE_CARD_TITLE])
        assert.deepEqual(componentPageDraft({ ...base, title }), {
            items: [{ from: ITEM, revision: 1, on: 'chart', view: 'line' }],
        });
    assert.deepEqual(componentPageDraft({ ...base, title: 'é'.repeat(120) }), {
        title: 'é'.repeat(120),
        items: [{ from: ITEM, revision: 1, on: 'chart', view: 'line' }],
    });
});

test('a page draft holds the words and views of a canvas, and names each part it cannot hold', () => {
    const widgets = [
        { id: 'line', kind: 'chart', chartType: 'line', slot: 0 },
        { id: 'bar', kind: 'chart', chartType: 'bar', slot: 1 },
        { id: 'note', kind: 'text', title: 'Context', body: 'One «quoted».\n\nTwo\u00a0words.' },
    ];
    const draftOf = (extra: Record<string, unknown>, title = 'Aid') =>
        componentPageDraft({
            kind: 'canvas',
            title,
            latest: true,
            cards: [
                { component_id: ITEM, revision: 1 },
                { component_id: LAST, revision: 1 },
            ],
            payload: { widgets, ...extra },
        });
    const note = {
        kind: 'note',
        on: 'note',
        title: 'Context',
        text: 'One «quoted».\n\nTwo\u00a0words.',
    };

    assert.deepEqual(
        draftOf({
            titles: { line: 'My\ntitle' },
            notes: { bar: 'Read\nthis' },
            views: { line: 'chart-table' },
            pads: { line: 0 },
        }),
        {
            title: 'Aid',
            items: [
                { from: ITEM, revision: 1, on: 'line', title: 'My title', view: 'table' },
                { from: LAST, revision: 1, on: 'bar', note: 'Read\nthis', view: 'bar' },
                note,
            ],
        },
    );

    const question = `How much aid\nreached «Kenya» ${'and its neighbours '.repeat(10)}in 2020?`;
    const long = draftOf({}, question);

    assert.ok(long && !('limits' in long));
    assert.equal(long.text, question);
    assert.ok(
        long.title?.startsWith('How much aid reached «Kenya» and') && long.title.endsWith('…'),
    );
    assert.ok(Array.from(long.title ?? '').length <= 120);

    const past = 'x'.repeat(1001);

    for (const [extra, limits] of [
        [{ titles: { line: past } }, [{ cause: 'title', id: 'line' }]],
        [{ notes: { bar: past } }, [{ cause: 'note', id: 'bar' }]],
        // A component made as a table has no chart to show.
        [
            {
                widgets: [{ id: 'made', kind: 'table', slot: 0 }, widgets[1]],
                views: { made: 'chart-bar' },
            },
            [{ cause: 'view', id: 'made' }],
        ],
        [
            { textCards: [{ id: 'long', kind: 'text', title: past, body: past }] },
            [
                { cause: 'title', id: 'long' },
                { cause: 'text', id: 'long' },
            ],
        ],
        [{ theme: { font: 'other' } }, [{ cause: 'theme' }]],
        [
            {
                textCards: Array.from({ length: 22 }, (_, at) => ({
                    id: `t${at}`,
                    kind: 'text',
                    body: '',
                })),
            },
            [{ cause: 'count' }],
        ],
    ] as const) {
        assert.deepEqual(draftOf(extra), { limits });
    }
});

test('a note too long beside the text of its card is a page limit, and is told beside other refusals', async () => {
    const note = { pointer: '/items/1/note', code: 'request_invalid', action: 'fix' };
    const undrawn = { ...note, pointer: '/items/1', cause: 'item_undrawn' };
    const refused = (items: object[]) =>
        createComponentShare(
            shareBackend(() => problemReply(400, 'request_invalid', { ...note, params: { items } }))
                .backend,
            shareOf(true, { notes: { chart: 'My note' } }),
            'owner',
            { action: 'one' },
        );

    await assert.rejects(refused([note]), {
        code: 'share_page_limits',
        limits: [{ cause: 'note_and_text', id: 'chart' }],
    });
    // One card can have both.
    await assert.rejects(refused([undrawn, note]), {
        code: 'share_cards_refused',
        cards: [
            { cause: 'unavailable', id: 'chart' },
            { cause: 'note_and_text', id: 'chart' },
        ],
    });

    const cards = readRefusedCards([
        { cause: 'note_and_text', title: 'Aid' },
        { cause: 'changed', title: 'Debt' },
    ]);
    const said = refusedCardsText({ cards }, false);

    assert.ok(said.startsWith(limitsText([{ cause: 'note_and_text', title: 'Aid' }])));
    assert.match(said, /"Debt"/);
});

test('a refused create names each card at fault, and any other refusal keeps its code', async () => {
    const refusal = (create: () => Response) =>
        createComponentShare(shareBackend(create).backend, shareOf(true), 'owner', {
            action: 'one',
        });

    // The chart is the page's second item.
    for (const [status, code, pointer, cause, reason] of [
        [400, 'request_invalid', '/items/1', 'item_changed', 'changed'],
        [400, 'request_invalid', '/items/1', 'item_unpublished', 'unpublished'],
        [400, 'request_invalid', '/items/1', 'item_undrawn', 'unavailable'],
        [400, 'request_invalid', '/items/1', undefined, 'refused'],
        [400, 'request_invalid', '/items/1/title', undefined, 'refused'],
        [404, 'not_found', '/items/1', undefined, 'unavailable'],
        [404, 'version_unknown', '/items/1', 'unknown_to_the_site', 'unavailable'],
        [410, 'version_withdrawn', '/items/1', undefined, 'unavailable'],
        [422, 'select_limit_exceeded', '/items/1', undefined, 'rows'],
        [422, 'binding_invalid', '/items/1', undefined, 'refused'],
    ] as const) {
        const problem = { pointer, code, action: 'fix', ...(cause && { cause }) };

        await assert.rejects(
            refusal(() => problemReply(status, code, { ...problem, params: { items: [problem] } })),
            { code: 'share_cards_refused', cards: [{ cause: reason, id: 'chart' }] },
            `${code} ${cause} ${pointer}`,
        );
    }

    const several = [
        { pointer: '/items/0/text', code: 'request_invalid', action: 'fix' },
        { pointer: '/items/1', code: 'request_invalid', action: 'fix', cause: 'item_changed' },
    ];
    const passing = { pointer: '/items/0', code: 'capacity_exhausted', action: 'retry' };

    await assert.rejects(
        refusal(() =>
            problemReply(400, 'request_invalid', { ...several[0], params: { items: several } }),
        ),
        {
            code: 'share_cards_refused',
            cards: [
                { cause: 'refused', id: 'context' },
                { cause: 'changed', id: 'chart' },
            ],
        },
    );

    // A card whose own fault may pass is not named among those to change.
    await assert.rejects(
        refusal(() =>
            problemReply(400, 'request_invalid', {
                ...several[1],
                params: { items: [passing, several[1]] },
            }),
        ),
        { cards: [{ cause: 'changed', id: 'chart' }] },
    );

    // A body that does not match its schema has a pointer alone.
    await assert.rejects(
        refusal(() => problemReply(400, 'request_invalid', { pointer: '/items/1/text' })),
        { cards: [{ cause: 'refused', id: 'chart' }] },
    );

    for (const [status, code, pointer, retryable] of [
        [400, 'request_invalid', '/layout', false],
        [410, 'version_withdrawn', undefined, false],
        [503, 'service_unavailable', '/items/1', true],
    ] as const) {
        await assert.rejects(
            refusal(() => problemReply(status, code, { ...(pointer && { pointer }) })),
            { code, retryable },
        );
    }

    // A create answered with a body that was cut off may have made the page.
    await assert.rejects(
        refusal(() =>
            Object.assign(componentJson(PAYLOAD, { status: 201 }), {
                json: async () => {
                    throw new DOMException('The call timed out.', 'TimeoutError');
                },
            }),
        ),
        { code: 'backend_invalid', retryable: true },
    );
});

test('CSV serves the selected fixed rows and refuses a different page, item, or live draw', async () => {
    const version = 'cv_00000000000000000000007361766564';
    const card = {
        ...COMPONENT,
        id: ITEM,
        kind: 'line',
        revision: 3,
        drawn_on: { version },
        payload: {
            rows: [
                { ...row(-7), label: '=1+2', unit: 'USD' },
                { ...row(null, '2021'), label: 'a,"b"', unit: 'USD' },
            ],
        },
        items: undefined,
    };
    const url = new URL(sharedComponentCsvHref({ id: ID, revision: 1 }, card, version, 1), APIS);
    let page = { ...PAYLOAD, share_code: 'Code1234', items: [card] };
    let calls = 0;
    const read = () =>
        componentShareCsv(
            {
                base: APIS,
                fetch: async (target, init) => {
                    assert.equal(
                        String(target),
                        `${APIS}/v2/components/${ID}?expand=items&revision=1`,
                    );
                    assert.equal(new Headers(init?.headers).get('authorization'), null);
                    return codedPageJson(page);
                },
            },
            ID,
            url.searchParams,
            async ({ shareCode }) => {
                calls++;
                return `https://developmentfinance.org/s/${shareCode}`;
            },
        );
    assert.ok(
        sharedComponentCsvHref(
            { id: ID, shareCode: 'Code1234', revision: 1 },
            card,
            version,
            1,
        ).startsWith('/s/Code1234/data.csv?'),
    );

    const exported = await read();
    assert.equal(exported.status, 200);
    assert.equal(exported.headers.get('cache-control'), 'no-store');
    assert.equal(
        exported.headers.get('link'),
        '<https://developmentfinance.org/s/Code1234>; rel="cite-as"',
    );
    assert.equal(
        await exported.text(),
        `stat_var,stat_var_label,time_period,value,label,unit\r\nsv,Aid,2020,-7,'=1+2,USD\r\nsv,Aid,2021,,"a,""b""",USD\r\n`,
    );

    for (const changed of [
        { ...page, revision: 2 },
        { ...page, published: false },
        { ...page, items: [{ ...card, published: false }] },
        { ...page, items: [{ ...card, id: ID }] },
        { ...page, items: [{ ...card, revision: 4 }] },
        {
            ...page,
            items: [{ ...card, drawn_on: { version: 'cv_00000000000000007265706c61636564' } }],
        },
    ]) {
        page = changed;
        assert.equal((await read()).status, 404);
    }

    assert.equal(calls, 1);
});

test('a mapped snapshot bundle uses the frame saved in its page slot', async () => {
    const item = {
        ...COMPONENT,
        id: ITEM,
        kind: 'line',
        source: { ...SOURCE, version: 'cv_00000000000000000000000000000061' },
        drawn_on: { version: 'cv_00000000000000000000000000000062' },
        links: {
            version_data:
                '/v2/datasets/spec_00000000000000000000000000000062/versions/cv_00000000000000000000000000000062/data?format=csv',
        },
    };
    const backend = {
        base: APIS,
        fetch: async (target: string | URL | Request) => {
            assert.equal(String(target), `${APIS}/v2/components/${ID}?expand=items&revision=1`);
            return componentJson({ ...PAYLOAD, items: [item] });
        },
    };
    const chosen = new URL(
        sharedComponentBundleHref(PAYLOAD, item, 'cv_00000000000000000000000000000062', 1),
        APIS,
    );
    assert.equal(chosen.pathname, `/s/${ID}/download`);
    assert.deepEqual(await readSharedBundle(backend, ID, chosen.searchParams), {
        dataset: 'spec_00000000000000000000000000000062',
        version: 'cv_00000000000000000000000000000062',
    });
    chosen.searchParams.set('content_version', 'cv_00000000000000000000000000000061');
    assert.equal(await readSharedBundle(backend, ID, chosen.searchParams), null);
});

test('alias and component probes can preserve withdrawal as a terminal refusal', async () => {
    const backend = {
        base: APIS,
        fetch: async () => problemReply(410, 'component_withdrawn'),
    };
    assert.equal(await readComponent(backend, ID), null);
    assert.equal(await resolveComponentAlias(backend, LEGACY), null);
    await assert.rejects(readComponent(backend, ID, { throwWithdrawn: true }), {
        code: 'component_withdrawn',
        status: 410,
    });
    await assert.rejects(resolveComponentAlias(backend, LEGACY, { throwWithdrawn: true }), {
        code: 'component_withdrawn',
        status: 410,
    });
});

test('a slot-only CSV link follows freezes and replacements, and refuses empty and hidden slots and notes', async (t) => {
    const other = 'comp_00000000000000000000000003';
    const live = {
        ...COMPONENT,
        id: ITEM,
        kind: 'line',
        drawn_on: { version: 'cv_00000000000000000000000000000061', since: '2026-12-17T00:00:00Z' },
        payload: { rows: [row(3)] },
        items: undefined,
    };
    const replaced = { ...live, id: other, payload: { rows: [row(5)] } };
    let body: Record<string, unknown> = { ...PAYLOAD, items: [live] };
    let withdrawn = false;
    let malformed = false;
    let reads = 0;
    const backend = {
        base: APIS,
        fetch: async (target: string | URL | Request, init?: RequestInit) => {
            assert.equal(String(target), `${APIS}/v2/components/${ID}?expand=items`);
            assert.equal(new Headers(init?.headers).get('authorization'), null);
            reads++;
            return withdrawn
                ? problemReply(410, 'component_withdrawn')
                : malformed
                  ? contractExempt(
                        componentJson(body),
                        'a page item with no id, or with an unnamed row, proves the CSV link refuses a broken page with 502',
                    )
                  : componentJson(body);
        },
    };
    const read = (query = 'slot=1') =>
        componentShareCsv(
            backend,
            ID,
            new URLSearchParams(query),
            async () => `https://developmentfinance.org/s/${ID}`,
        );
    assert.equal(await (await read()).text(), rowsCsv(3));
    body = { ...PAYLOAD, revision: 2, items: [replaced] };
    const next = await read();
    assert.equal(next.headers.get('cache-control'), 'no-store');
    assert.equal(await next.text(), rowsCsv(5));

    // A frozen slot carries its saved drawing with no served-since time.
    const saved = (card: typeof live, value: number) => ({
        ...card,
        drawn_on: { version: 'cv_00000000000000000000000000000061' },
        payload: { rows: [row(value)] },
    });

    body = { ...PAYLOAD, revision: 3, items: [saved(replaced, 5)] };
    assert.equal(await (await read()).text(), rowsCsv(5));
    body = { ...PAYLOAD, revision: 4, items: [saved(live, 7)] };
    assert.equal(await (await read()).text(), rowsCsv(7));

    for (const hidden of [
        { ...body, published: false },
        { ...body, items: [] },
        { ...body, items: [other] },
        { ...body, items: [{ ...replaced, published: false }] },
        { ...body, items: [{ ...replaced, kind: 'note', text: 'Context' }] },
        { ...body, items: [{ ...replaced, payload: undefined }] },
    ]) {
        body = hidden;
        assert.equal((await read()).status, 404);
    }

    // The page's problems tell a slot that may be drawn later from one that shows nothing.
    for (const [code, action, status, retryable] of [
        ['version_withdrawn', 'stop', 404, false],
        ['service_unavailable', 'retry', 502, true],
    ] as const) {
        body = { ...PAYLOAD, items: [other], problems: [{ pointer: '/items/0', code, action }] };
        const refused = await read();
        assert.equal(refused.status, status, code);
        assert.equal((await refused.json()).retryable, retryable, code);
    }

    const before = reads;
    for (const query of ['slot=1&slot=1', 'slot=1&page_revision=2', 'slot=01', 'slot=25']) {
        assert.equal((await read(query)).status, 404);
    }
    assert.equal(reads, before);

    body = { ...PAYLOAD, items: [{ ...replaced, id: undefined }, replaced] };
    malformed = true;
    assert.equal((await read()).status, 502);

    // Rows the site cannot read are a broken reply, logged once for the page.
    const logged = t.mock.method(console, 'error', () => {});
    const mislabelled = { ...row(5), stat_var_label: 7 };
    const undated = { ...row(5), time_period: undefined };

    for (const rows of [[mislabelled], [undated], [row(5), undated]]) {
        const card = { ...replaced, payload: { rows } };

        body = { ...PAYLOAD, items: [card, { ...card, id: ITEM }] };
        logged.mock.resetCalls();
        const refused = await read();
        assert.equal(refused.status, 502);
        const { code, retryable } = await refused.json();
        assert.deepEqual({ code, retryable }, { code: 'backend_invalid', retryable: false });
        assert.deepEqual(
            logged.mock.calls.map((call) => call.arguments[1]),
            [{ component: ID, dropped: 2, reason: 'not_a_frame_row' }],
        );
    }

    // A row of an API that sends no variable name is whole.
    body = {
        ...PAYLOAD,
        items: [{ ...replaced, payload: { rows: [{ ...row(5), stat_var_label: undefined }] } }],
    };
    assert.equal(await (await read()).text(), 'stat_var,time_period,value\r\nsv,2020,5\r\n');

    const unreachable = await componentShareCsv(
        { ...backend, fetch: async () => Promise.reject(new TypeError('fetch failed')) },
        ID,
        new URLSearchParams('slot=1'),
        async () => '',
    );
    assert.equal(unreachable.status, 502);
    assert.equal((await unreachable.json()).retryable, true);

    withdrawn = true;
    const terminal = await read();
    assert.equal(terminal.status, 410);
    assert.equal((await terminal.json()).code, 'component_withdrawn');
});
