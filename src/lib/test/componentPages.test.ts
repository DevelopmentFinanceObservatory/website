import assert from 'node:assert/strict';
import test from 'node:test';
import { setImmediate } from 'node:timers/promises';

import { createApisFetch } from '../apisAuth.ts';
import {
    type Component,
    componentOf,
    componentRecordOf,
    mutatePage,
    readComponent,
    resolveComponentAlias,
} from '../components/client.ts';
import { componentEmbedText } from '../components/embedText.ts';
import { sharedComponentBundleHref, sharedComponentCsvHref } from '../components/paths.ts';
import { readSharedBundle } from '../components/shareDrawing.ts';
import { readComponentChart, readSharedComponent, withCharts } from '../components/shareChart.ts';
import { componentShareCsv } from '../components/shareCsv.ts';
import { SharesError } from '../chat/apisShares.ts';
import { SPAN_DEFAULT } from '../../components/organisms/Studio/canvas/layout.ts';
import { faceCaveatsOf } from '../studio/liveCards.ts';
import { tableUnit } from '../studio/tableFit.ts';
import {
    CardsRefusedError,
    componentPageDraft,
    createComponentShare,
} from '../components/sharePages.ts';
import {
    CACHE,
    COMPONENT_BASE,
    componentJson,
    datasetRef,
    problemReply,
} from './contractBodies.ts';
import { contractExempt } from './contractReplies.ts';
import { fakeClock } from './fakeClock.ts';
import { lineDrawing } from './lineDrawing.ts';

const APIS = 'https://apis.example.org';
const ID = 'comp_00000000000000000000000001';
const ITEM = 'comp_00000000000000000000000002';
const LAST = 'comp_00000000000000000000000003';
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
/** A create's answer: the request's dataset id becomes the served reference. */
const served = (body: { source?: { dataset: string; version?: string } }) =>
    body.source
        ? { ...body, source: { ...body.source, dataset: datasetRef(body.source.dataset) } }
        : body;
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

/** The first-party drawing of the line chart `id` at `revision`, drawn on `version`, whose one
 *  value is 212.4 in 2020. `drawnRevision` is the revision the drawing inside it names. */
const drawingReply = (
    id: string,
    revision: number,
    { drawnRevision = revision, version = CV_1 }: { drawnRevision?: number; version?: string } = {},
): Response => {
    return componentJson(
        {
            ...COMPONENT,
            id,
            revision,
            kind: 'line',
            drawn_on: { version },
            payload: {
                rows: [row(212.4)],
                chart: lineDrawing(id, { revision: drawnRevision, version }),
            },
        },
        { headers: { 'cache-control': CACHE.noStore } },
    );
};

/** A page's line card on `version`: live, refreshed onto it, or fixed to it. */
const lineItem = (id: string, version: string, live: boolean) => ({
    ...COMPONENT,
    id,
    kind: 'line',
    select: { intent: { type: 'line_chart' } },
    source: { ...SOURCE, ...(live ? {} : { version }) },
    drawn_on: { version, ...(live ? { since: COMPONENT.created_at } : {}) },
    payload: { rows: [row(212.4)] },
});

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

const itemOf = (page: Component | null): Component => {
    const item = page?.items[0];

    assert.ok(item && typeof item !== 'string');

    return item;
};

test('a native chart comes from the first-party drawing, of a fixed card’s revision or a live card’s latest version', async (t) => {
    const errors = t.mock.method(console, 'error', () => {});
    const drawing = `/internal/presentation/components/${ITEM}/drawing`;
    // The live card was made on CV_1 and has refreshed to CV_2. dfo-apis draws a named revision on
    // the version it was made on.
    const { backend, calls } = drawingBackend((url) =>
        drawingReply(ITEM, 1, { version: url.searchParams.has('revision') ? CV_1 : CV_2 }),
    );

    for (const [live, version, path] of [
        [false, CV_1, `${drawing}?revision=1`],
        [true, CV_2, drawing],
    ] as const) {
        const page = componentOf({ ...PAYLOAD, items: [lineItem(ITEM, version, live)] });

        assert.ok(page);
        // The public read carries no drawing, so it shows none.
        assert.equal(itemOf(page).chart, null);

        const drawn = await withCharts(backend, page, 'owner');

        assert.ok(drawn);

        const { chart } = itemOf(drawn);

        assert.deepEqual(calls.splice(0), [{ path, authorization: 'Bearer owner' }]);
        assert.equal(drawn.chart, null);
        assert.ok(chart?.kind === 'chart');
        assert.equal(chart.chartType, 'line');
        assert.equal(chart.series[0]?.values[0], 212.4);
        assert.equal(chart.source, 'World Development Indicators');
    }

    assert.equal(errors.mock.callCount(), 0);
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

/** `drawingReply`'s drawing of ITEM, with the component of a table or key number in it. */
const cardDrawing = async (kind: 'line' | keyof typeof RESOLVED) => {
    const body = await drawingReply(ITEM, 1).json();

    body.kind = kind;
    if (kind !== 'line') body.payload.chart.resolved_payload.component = RESOLVED[kind];
    body.payload.chart.fact_summary.unit = 'Person';

    return body;
};

test('a chart, a table and a key number draw as Studio cards, with their unit and source', async (t) => {
    const errors = t.mock.method(console, 'error', () => {});

    for (const kind of ['line', 'table', 'key_number'] as const) {
        const { backend } = drawingBackend(async () =>
            componentJson(await cardDrawing(kind), {
                headers: { 'cache-control': CACHE.noStore },
            }),
        );
        const page = componentOf({
            ...PAYLOAD,
            items: [{ ...lineItem(ITEM, CV_1, false), kind }],
        });

        assert.ok(page);

        const drawn = await withCharts(backend, page);

        assert.ok(drawn);

        const { chart } = itemOf(drawn);

        assert.equal(chart?.kind, kind === 'line' ? 'chart' : kind);
        assert.equal(chart.source, 'World Development Indicators');
        // The unit that heads a table's values.
        assert.equal(tableUnit(chart), 'Person');

        const text = componentEmbedText(drawn, 'https://site.test/s/x');

        assert.equal(text.complete, true);
        assert.ok(text.lines.some((line) => line.includes('World Development Indicators')));
    }

    assert.equal(errors.mock.callCount(), 0);
});

test('a drawn card states each warning of its version once, a gap in the words of its drawing', async (t) => {
    t.mock.method(console, 'error', () => {});

    const warning = (code: string) => ({ code, severity: 'warn', detail: `The ${code} text.` });
    const card = {
        ...lineItem(ITEM, CV_1, false),
        warnings: ['official_donors_read', 'reporters_summed', 'empty_result'].map(warning),
    };
    const body = await cardDrawing('line');

    // The drawing words a gap with the names of its places. One with no text shows nowhere on it.
    body.payload.chart.resolved_payload.provenance.warnings = [
        {
            code: 'official_donors_read',
            kind: 'coverage_gap',
            detail: 'Official donors only: Kenya.',
        },
        { code: 'reporters_summed', kind: 'comparability_break', detail: 'Reporters overlap.' },
        { code: 'empty_result', kind: 'coverage_gap', detail: ' ' },
    ];

    const read = async (answer: () => Response) => {
        const page = componentOf({ ...PAYLOAD, items: [card] });

        assert.ok(page);

        return itemOf(await withCharts(drawingBackend(answer).backend, page));
    };
    const { chart, warnings } = await read(() =>
        componentJson(body, { headers: { 'cache-control': CACHE.noStore } }),
    );

    assert.deepEqual(faceCaveatsOf(chart?.info), [
        'Official donors only: Kenya.',
        'The reporters_summed text.',
        'The empty_result text.',
    ]);
    // With no card drawn, the component's own list is the only place that states them.
    assert.deepEqual((await read(() => problemReply(404, 'not_found'))).warnings, warnings);
    assert.equal(warnings.length, 3);
});

test('a card whose rows were chosen without an intent keeps them, and reads and logs nothing', async (t) => {
    const errors = t.mock.method(console, 'error', () => {});

    for (const kind of ['line', 'table', 'key_number']) {
        for (const select of [{ latest: 1 }, undefined]) {
            const { backend, calls } = drawingBackend(() => problemReply(404, 'not_found'));
            const item = { ...lineItem(ITEM, CV_1, false), kind, select };
            const page = componentOf({ ...PAYLOAD, items: [item] });

            assert.ok(page);

            const drawn = await withCharts(backend, page);

            assert.ok(drawn);

            assert.equal(calls.length, 0);
            assert.equal(itemOf(drawn).chart, null);
            assert.equal(itemOf(drawn).rows.length, 1);
            // Nothing is left to read, so the dialog does not ask again.
            assert.equal(componentEmbedText(drawn, 'https://site.test/s/x').complete, true);
        }
    }

    assert.equal(errors.mock.callCount(), 0);
});

test('a drawing read that fails, or draws another card, revision or version, shows no chart and logs once', async (t) => {
    const errors = t.mock.method(console, 'error', () => {});
    const card = itemOf(componentOf({ ...PAYLOAD, items: [lineItem(ITEM, CV_2, true)] }));
    const firstParty = (env: Record<string, string>, reply: () => Response) => {
        const send = createApisFetch({
            env: { SEARCH_API_BASE: APIS, ...env },
            fetchImpl: async () => reply(),
        });

        return ((input: string | URL, init?: RequestInit) =>
            send(input, init, 'firstParty')) as typeof fetch;
    };
    const answering = (reply: () => Response) => async () => reply();
    const redirect = () =>
        new Response(null, {
            status: 308,
            headers: { location: '/x', 'cache-control': CACHE.noStore },
        });

    for (const [fetchImpl, status, code] of [
        [answering(() => drawingReply(LAST, 1, { version: CV_2 })), 200, 'backend_invalid'],
        [
            answering(() => drawingReply(ITEM, 2, { version: CV_2, drawnRevision: 1 })),
            200,
            'backend_invalid',
        ],
        [
            answering(() => drawingReply(ITEM, 1, { version: CV_2, drawnRevision: 2 })),
            200,
            'backend_invalid',
        ],
        [answering(() => drawingReply(ITEM, 1, { version: CV_1 })), 200, 'drawn_version_changed'],
        [answering(() => problemReply(401, 'unauthenticated')), 401, 'unauthenticated'],
        [
            async () => {
                throw new TypeError('fetch failed');
            },
            undefined,
            'backend_unreachable',
        ],
        [
            firstParty({ LIVE_REFRESH_PRINCIPAL: 'refresh-secret' }, redirect),
            undefined,
            'redirect_refused',
        ],
        [firstParty({}, redirect), undefined, 'proof_unset'],
    ] as const) {
        assert.equal(await readComponentChart({ base: APIS, fetch: fetchImpl }, card), null, code);
        assert.deepEqual(
            errors.mock.calls.map((call) => call.arguments[1]),
            [{ component: ITEM, status, code }],
        );
        errors.mock.resetCalls();
    }
});

test('a card whose drawing is refused as withdrawn leaves the page, and any other refused card keeps its rows', async (t) => {
    t.mock.method(console, 'error', () => {});

    for (const [status, code, withdrawn] of [
        [410, 'version_withdrawn', true],
        [410, 'version_replaced', true],
        [410, 'component_withdrawn', true],
        // The file is past its keeping, and its values stand.
        [410, 'version_expired', false],
        [503, 'service_unavailable', false],
    ] as const) {
        const { backend } = drawingBackend((url) =>
            url.pathname.includes(ITEM) ? problemReply(status, code) : drawingReply(LAST, 1),
        );
        const page = componentOf({
            ...PAYLOAD,
            items: [lineItem(ITEM, CV_1, false), lineItem(LAST, CV_1, false)],
        });
        const single = componentOf(lineItem(ITEM, CV_1, false));

        assert.ok(page && single);

        const drawn = await withCharts(backend, page);
        const [first, second] = drawn?.items ?? [];

        if (withdrawn) {
            // As dfo-apis names an item it does not serve.
            assert.equal(first, ITEM, code);
        } else {
            assert.ok(typeof first === 'object' && first.rows.length === 1, code);
        }

        assert.ok(drawn && typeof second === 'object' && second.chart);

        const text = componentEmbedText(drawn, 'https://site.test/s/x');

        // The line names the publisher of every card shown, or none.
        assert.equal(text.lines.length, withdrawn ? 1 : 0, code);
        assert.equal(text.complete, withdrawn, code);
        assert.equal((await withCharts(backend, single)) === null, withdrawn, code);
    }
});

test('a Library page is withdrawn with every data card it shows, and any other refusal keeps the page', async (t) => {
    t.mock.method(console, 'error', () => {});

    const card = { ...lineItem(ITEM, CV_1, false), select: { intent: {} } };
    const note = { ...COMPONENT, id: LAST, kind: 'note', text: 'Notes', live: undefined };
    // The page as `createComponentShare` makes it, and its items as dfo-apis serves them.
    const page = (...items: unknown[]) => componentJson({ ...PAYLOAD, items });
    const gone = (code: string) => problemReply(410, code);
    const unread = () => assert.fail('an extra read');

    for (const [label, top, item, drawing, expected, itemReads, withdrawn = []] of [
        [
            'item withdrawn',
            () => page(ITEM),
            () => problemReply(410, 'component_withdrawn'),
            unread,
            'withdrawn',
            1,
        ],
        [
            'version withdrawn',
            () => page(ITEM),
            () => problemReply(410, 'version_withdrawn'),
            unread,
            'withdrawn',
            1,
        ],
        [
            'version replaced',
            () => page(ITEM),
            () => problemReply(410, 'version_replaced'),
            unread,
            'withdrawn',
            1,
        ],
        ['expired', () => page(ITEM), () => problemReply(410, 'version_expired'), unread, ID, 1],
        ['missing', () => page(ITEM), () => problemReply(404, 'not_found'), unread, ID, 1],
        ['failed', () => page(ITEM), () => problemReply(503, 'service_unavailable'), unread, ID, 1],
        ['served', () => page(ITEM), () => componentJson(card), unread, ID, 1],
        [
            'drawing withdrawn',
            () => page(card),
            unread,
            () => gone('version_withdrawn'),
            'withdrawn',
            0,
        ],
        ['drawing expired', () => page(card), unread, () => gone('version_expired'), ID, 0],
        [
            'every card withdrawn',
            () => page(ITEM, ITEM, note),
            () => gone('version_withdrawn'),
            unread,
            'withdrawn',
            2,
        ],
        [
            'a card stands',
            () => page(ITEM, { ...card, id: LAST }),
            () => gone('version_withdrawn'),
            () => drawingReply(LAST, 1),
            ID,
            1,
            [ITEM],
        ],
        ['only notes', () => page(note), unread, unread, ID, 0],
        [
            'page withdrawn',
            () => problemReply(410, 'component_withdrawn'),
            unread,
            unread,
            'withdrawn',
            0,
        ],
        ['page expired', () => problemReply(410, 'version_expired'), unread, unread, null, 0],
        ['page missing', () => problemReply(404, 'not_found'), unread, unread, null, 0],
    ] as const) {
        const { backend, calls } = drawingBackend((url) =>
            url.pathname.endsWith('/drawing')
                ? drawing()
                : url.pathname.endsWith(ID)
                  ? top()
                  : item(),
        );
        const read = await readSharedComponent(backend, backend, ID, { byCards: true });

        assert.equal(read && typeof read === 'object' ? read.id : read, expected, label);
        assert.deepEqual((read as Component | null)?.withdrawnItems ?? [], withdrawn, label);
        assert.equal(
            calls.filter(({ path }) => path.startsWith(`/v2/components/${ITEM}`)).length,
            itemReads,
            label,
        );
    }

    const { backend } = drawingBackend(() => problemReply(503, 'service_unavailable'));

    await assert.rejects(readSharedComponent(backend, backend, ID, { byCards: true }), {
        status: 503,
    });
});

test('an item with no answer hides no other withdrawal of a Library page, and its reads end with the caller', async (t) => {
    t.mock.method(console, 'error', () => {});

    const ids = Array.from({ length: 5 }, (_, n) => `comp_0000000000000000000000001${n}`);
    const read = (item: (id: string) => Response | Promise<Response>, signal?: AbortSignal) => {
        const { backend, calls } = drawingBackend((url) =>
            url.pathname.endsWith(ID)
                ? componentJson({ ...PAYLOAD, items: ids })
                : item(url.pathname.split('/').at(-1)!),
        );
        const bounded = { ...backend, ...(signal && { signal }) };

        return readSharedComponent(bounded, bounded, ID, { byCards: true }).then((shown) => ({
            withdrawnItems: (shown as Component).withdrawnItems,
            reads: calls.length - 1,
        }));
    };

    assert.deepEqual(
        await read((id) =>
            id === ids[0]
                ? problemReply(503, 'service_unavailable')
                : problemReply(410, 'version_withdrawn'),
        ),
        { withdrawnItems: ids.slice(1), reads: 5 },
    );

    // One item has no answer, and then the caller's time ends in the second group.
    const deadline = new AbortController();

    assert.deepEqual(
        await read((id) => {
            if (id === ids[0]) return problemReply(503, 'service_unavailable');
            if (id === ids[3]) deadline.abort(new DOMException('late', 'TimeoutError'));

            return id === ids[3] || id === ids[4]
                ? Promise.reject(new Error('late'))
                : problemReply(410, 'version_withdrawn');
        }, deadline.signal),
        { withdrawnItems: ids.slice(1, 3), reads: 5 },
    );
});

test('the check of a page of 24 withdrawn items has ten seconds, and leaves the page when they run out', async (t) => {
    t.mock.method(console, 'error', () => {});

    const ids = Array.from({ length: 24 }, (_, n) => `comp_000000000000000000000000${n + 10}`);
    const clock = fakeClock(t);

    for (const [itemMs, withdrawn, elapsed] of [
        [200, 'withdrawn', 1_600],
        // Two groups of three end in time.
        [4_000, ids.slice(0, 6), 10_000],
    ] as const) {
        const backend = {
            base: APIS,
            fetch: async (target: string | URL | Request, init?: RequestInit) =>
                new URL(String(target)).pathname.endsWith(ID)
                    ? componentJson({ ...PAYLOAD, items: ids })
                    : clock.after(
                          itemMs,
                          () => problemReply(410, 'version_withdrawn'),
                          init?.signal,
                      ),
        };
        const read = await clock.run(readSharedComponent(backend, backend, ID, { byCards: true }));
        const { value } = read;

        assert.deepEqual(
            [value === 'withdrawn' ? value : value?.withdrawnItems, read.elapsed],
            [withdrawn, elapsed],
        );
    }
});

test('a page reads its charts three at a time, each into its own place', async () => {
    const ids = Array.from({ length: 7 }, (_, index) => `comp_0000000000000000000000001${index}`);
    let open = 0;
    let most = 0;
    const { backend, calls } = drawingBackend(async (url) => {
        most = Math.max(most, ++open);
        await setImmediate();
        open--;

        return drawingReply(url.pathname.split('/')[4]!, 1);
    });
    const page = componentOf({
        ...PAYLOAD,
        items: [
            ...ids.map((id) => lineItem(id, CV_1, false)),
            { ...COMPONENT, id: ITEM, kind: 'note', text: 'Notes' },
        ],
    });

    assert.ok(page);

    const drawn = await withCharts(backend, page);

    assert.ok(drawn);
    assert.equal(most, 3);
    assert.equal(calls.length, ids.length);
    assert.deepEqual(
        drawn.items.map((item) => typeof item !== 'string' && item.chart !== null),
        [...ids.map(() => true), false],
    );
});

test(
    'a page whose drawings hang shows no charts at one deadline, and reads no more of them',
    { timeout: 10_000 },
    async (t) => {
        const errors = t.mock.method(console, 'error', () => {});

        // A thousandth of each limit, on a timer that keeps the process alive.
        t.mock.method(AbortSignal, 'timeout', (ms: number) => {
            const controller = new AbortController();

            setTimeout(
                () => controller.abort(new DOMException('Timed out', 'TimeoutError')),
                ms / 1000,
            );

            return controller.signal;
        });

        let reads = 0;
        const hangs = ((_url, init) => {
            reads++;

            return new Promise((_resolve, reject) => {
                const { signal } = init!;

                if (signal!.aborted) reject(signal!.reason);
                else signal!.addEventListener('abort', () => reject(signal!.reason));
            });
        }) as typeof fetch;
        const page = componentOf({
            ...PAYLOAD,
            items: Array.from({ length: 7 }, (_, index) =>
                lineItem(`comp_0000000000000000000000001${index}`, CV_1, false),
            ),
        });

        assert.ok(page);

        const drawn = await withCharts({ base: APIS, fetch: hangs }, page);

        assert.ok(drawn);

        assert.equal(reads, 3);
        // One line for each read cut, and one for the four never sent.
        assert.equal(errors.mock.callCount(), 4);
        assert.deepEqual(errors.mock.calls[3]?.arguments[1], { component: ID, skipped: 4 });
        assert.ok(drawn.items.every((item) => typeof item !== 'string' && item.chart === null));
    },
);

test('make-fixed reads one strong validator before sending one merge patch', async () => {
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

        return componentJson(PAYLOAD, { headers: { etag: '"7374726f6e67"' } });
    };

    assert.equal(
        await mutatePage({ base: APIS, fetch: fetchImpl }, ID, 'owner-token', 'snapshot'),
        true,
    );
    assert.deepEqual(
        requests.map(({ url, method }) => [url, method]),
        [
            [`${APIS}/v2/components/${ID}`, 'GET'],
            [`${APIS}/v2/components/${ID}`, 'PATCH'],
        ],
    );
    assert.equal(requests[0]?.headers.get('accept-encoding'), 'identity');
    assert.equal(requests[1]?.headers.get('authorization'), 'Bearer owner-token');
    assert.equal(requests[1]?.headers.get('if-match'), '"7374726f6e67"');
    assert.equal(requests[1]?.headers.get('content-type'), 'application/merge-patch+json');
    assert.equal(requests[1]?.body, '{"fix":true,"require_snapshot":true}');
});

test('a refused snapshot never retries as a partial page fix', async () => {
    const writes: unknown[] = [];
    const fetchImpl: typeof fetch = async (_input, init) => {
        if (init?.method !== 'PATCH') {
            return componentJson(PAYLOAD, { headers: { etag: '"7374726f6e67"' } });
        }

        writes.push(JSON.parse(String(init.body)));

        return problemReply(400, 'request_invalid');
    };

    await assert.rejects(
        mutatePage({ base: APIS, fetch: fetchImpl }, ID, 'owner-token', 'snapshot'),
        { code: 'request_invalid' },
    );
    assert.deepEqual(writes, [{ fix: true, require_snapshot: true }]);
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
            { component: ITEM, on: 'chart', view: 'line' },
        ],
    });
    assert.equal(componentPageDraft({ ...input, kind: 'conversation' }), null);
});

test('a titled text card stays in canvas order as a native note', async () => {
    const noteId = 'comp_00000000000000000000000003';
    const note = { kind: 'note', title: 'Context', text: 'Notes' };
    const chart = { ...COMPONENT, kind: 'line', id: ITEM, source: SOURCE };
    const savedNote = { ...COMPONENT, ...note, id: noteId };
    const writes: unknown[] = [];
    const backend = {
        base: APIS,
        fetch: async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
            if (init?.method === 'POST') {
                const body = JSON.parse(String(init.body));
                writes.push(body);
                return componentJson(
                    body.kind === 'note'
                        ? savedNote
                        : { ...PAYLOAD, ...served(body), layout: undefined },
                    { status: 201 },
                );
            }
            if (String(input).endsWith(ITEM)) return componentJson(chart);
            return componentJson({ ...PAYLOAD, title: 'Share', items: [savedNote, chart] });
        },
    };
    await createComponentShare(
        backend,
        {
            kind: 'canvas',
            title: 'Share',
            latest: true,
            cards: [{ component_id: ITEM, revision: 1 }],
            payload: {
                widgets: [{ id: 'chart', kind: 'chart', chartType: 'line', slot: 0 }],
                textCards: [{ id: 'context', kind: 'text', title: 'Context', body: 'Notes' }],
                order: [['context'], ['chart']],
                layout: {
                    context: { col: 0, row: 0, w: 14, h: 7 },
                    chart: { col: 0, row: 8, w: 30, h: 25 },
                },
            },
        },
        'token',
        { action: 'share-one' },
    );
    assert.deepEqual(writes, [
        { ...note, published: true },
        {
            kind: 'page',
            published: false,
            title: 'Share',
            items: [noteId, ITEM],
            layout: [
                { place: 'new_line', width: 14, height: 7 },
                { place: 'new_line', width: 30, height: 25 },
            ],
        },
    ]);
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
    // A refusal of a card names it, whether its read says so or finds none.
    for (const [status, code, cause] of [
        [422, 'binding_invalid', 'refused'],
        [410, 'component_withdrawn', 'unavailable'],
    ] as const) {
        await assert.rejects(
            createComponentShare(
                { base: APIS, fetch: async () => problemReply(status, code) },
                base,
                'token',
                { action: 'one' },
            ),
            { code: 'share_cards_refused', retryable: false, cards: [{ cause, id: 'chart' }] },
        );
    }
    // The API refuses an empty title, so the page is sent without one.
    assert.deepEqual(componentPageDraft({ ...base, title: '' }), {
        items: [{ component: ITEM, on: 'chart', view: 'line' }],
    });
    assert.deepEqual(componentPageDraft({ ...base, title: 'é'.repeat(120) }), {
        title: 'é'.repeat(120),
        items: [{ component: ITEM, on: 'chart', view: 'line' }],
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
                { component: ITEM, on: 'line', title: 'My title', view: 'table' },
                { component: LAST, on: 'bar', note: 'Read\nthis', view: 'bar' },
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

for (const [label, own, notes, cause] of [
    [
        'a note too long beside the text',
        { text: 'x'.repeat(600) },
        'y'.repeat(500),
        'note_and_text',
    ],
    ['a text past the limit', { text: 'x'.repeat(1001) }, '', 'own_text'],
    ['a title past the limit', { title: 'x'.repeat(121) }, 'Read this', 'title'],
] as const) {
    test(`a card mapped from v1 with ${label} is named before anything is made`, async () => {
        const backend = {
            base: APIS,
            fetch: async (_input: Parameters<typeof fetch>[0], init?: RequestInit) => {
                assert.notEqual(init?.method, 'POST');

                return componentJson({
                    ...COMPONENT,
                    kind: 'line',
                    id: ITEM,
                    source: { ...SOURCE, version: CV_1 },
                    ...own,
                });
            },
        };

        await assert.rejects(
            createComponentShare(
                backend,
                {
                    kind: 'canvas',
                    title: 'Aid',
                    latest: true,
                    cards: [{ component_id: ITEM, revision: 1 }],
                    payload: {
                        widgets: [{ id: 'chart', kind: 'chart', chartType: 'line', slot: 0 }],
                        notes: { chart: notes },
                    },
                },
                'token',
                { action: 'share-one' },
            ),
            { limits: [{ cause, id: 'chart' }] },
        );
    });
}

test('a share refused at its third card withdraws the two copies it made and names the card', async (t) => {
    t.mock.method(console, 'error', () => {});

    const ids = [6, 7, 8].map((at) => `comp_${String(at).padStart(26, '0')}`);
    const share = async (refuse: () => Response) => {
        const live = new Set<string>();
        const backend = {
            base: APIS,
            fetch: async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
                const id = new URL(String(input)).pathname.split('/').at(-1)!;

                if (init?.method === 'POST') {
                    if (live.size === 2) return refuse();

                    const copy = `comp_${String(live.size + 20).padStart(26, '0')}`;

                    live.add(copy);

                    return componentJson(
                        { ...COMPONENT, ...served(JSON.parse(String(init.body))), id: copy },
                        { status: 201 },
                    );
                }
                if (init?.method === 'DELETE') {
                    assert.equal(new Headers(init.headers).get('if-match'), '"6f6e65"');
                    live.delete(id);

                    return new Response(null, {
                        status: 204,
                        headers: { 'cache-control': CACHE.noStore },
                    });
                }

                return componentJson(
                    { ...COMPONENT, kind: 'line', id, source: SOURCE },
                    { headers: { etag: '"6f6e65"' } },
                );
            },
        };
        const error = await createComponentShare(
            backend,
            {
                kind: 'canvas',
                title: 'Aid',
                latest: true,
                cards: ids.map((component_id) => ({ component_id, revision: 1 })),
                payload: {
                    widgets: ids.map((_, slot) => ({
                        id: `c${slot}`,
                        kind: 'chart',
                        chartType: 'line',
                        slot,
                    })),
                    notes: { c0: 'One', c1: 'Two', c2: 'Three' },
                },
            },
            'owner',
            { action: 'share-one' },
        ).catch((caught: unknown) => caught);

        return { error, left: live.size };
    };

    const refused = await share(() => problemReply(422, 'select_limit_exceeded'));

    assert.ok(refused.error instanceof CardsRefusedError);
    assert.deepEqual(refused.error.cards, [{ cause: 'rows', id: 'c2' }]);
    assert.equal(refused.left, 0);

    // A retry finishes this one with the copies it finds.
    const busy = await share(() => problemReply(503, 'service_unavailable'));

    assert.ok(busy.error instanceof SharesError);
    assert.deepEqual([busy.error.code, busy.error.retryable], ['service_unavailable', true]);
    assert.equal(busy.left, 2);

    // So does one whose third create was made and answered with a body that was cut off.
    const cut = await share(() =>
        Object.assign(componentJson({ ...COMPONENT, id: ID, kind: 'line' }, { status: 201 }), {
            json: async () => {
                throw new DOMException('The call timed out.', 'TimeoutError');
            },
        }),
    );

    assert.ok(cut.error instanceof SharesError);
    assert.deepEqual([cut.error.code, cut.error.retryable], ['backend_invalid', true]);
    assert.equal(cut.left, 2);
});

// How the component is shown, the canvas's choice for its card, its new title, and the view of the
// copy that is made of it.
for (const [label, own, picked, title, asked] of [
    ['a retitled line chart shown as a table', undefined, 'chart-table', 'My title', 'table'],
    ['a line chart shown as bars', undefined, 'chart-bar', undefined, 'bar'],
    ['a component of a table view shown as its line', 'table', undefined, undefined, undefined],
    ['a component of a table view shown as it is', 'table', 'chart-table', undefined, null],
    ['a component of a view the site does not know', 'map', undefined, undefined, null],
] as const) {
    test(`${label} is shared ${asked === null ? 'as it is' : 'as a copy of its kind and whole selection'}`, async () => {
        const copyId = 'comp_00000000000000000000000004';
        const select = {
            intent: { select: { country: 'KEN' }, scale: 'log', range: { min: 0, max: 9 } },
        };
        const chart = { ...COMPONENT, kind: 'line', id: ITEM, source: SOURCE, select, view: own };
        const question = `Which donors gave ${'the most aid '.repeat(12)}?`;
        const writes: Record<string, unknown>[] = [];
        const viewJson = (body: unknown, init?: ResponseInit): Response => {
            const reply = componentJson(body, init);

            return own === 'map'
                ? contractExempt(reply, 'a view the pinned contract does not have')
                : reply;
        };
        let item: unknown = chart;
        let page: Record<string, unknown> = {};
        const backend = {
            base: APIS,
            fetch: async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
                if (init?.method === 'POST') {
                    const body = JSON.parse(String(init.body));

                    if (body.kind === 'page') {
                        page = body;

                        return componentJson({ ...PAYLOAD, ...body }, { status: 201 });
                    }

                    writes.push(body);
                    item = { ...COMPONENT, ...served(body), id: copyId };

                    return viewJson(item, { status: 201 });
                }

                return viewJson(
                    String(input).endsWith(ITEM)
                        ? chart
                        : { ...PAYLOAD, title: page.title, text: page.text, items: [item] },
                );
            },
        };

        await createComponentShare(
            backend,
            {
                kind: 'canvas',
                title: question,
                latest: true,
                cards: [{ component_id: ITEM, revision: 1 }],
                payload: {
                    widgets: [{ id: 'chart', kind: 'chart', chartType: 'line', slot: 0 }],
                    ...(title && { titles: { chart: title }, notes: { chart: 'My note' } }),
                    ...(picked && { views: { chart: picked } }),
                },
            },
            'token',
            { action: 'share-one' },
        );

        assert.deepEqual(
            writes,
            asked === null
                ? []
                : [
                      {
                          kind: 'line',
                          ...(asked && { view: asked }),
                          published: true,
                          ...(title && { title, text: 'My note' }),
                          source: { dataset: 'spec_00000000000000000000000000000061' },
                          select,
                      },
                  ],
        );
        assert.deepEqual(page.items, [asked === null ? ITEM : copyId]);
        assert.equal(page.text, question);
    });
}

for (const mode of ['live', 'snapshot', 'same-frame edit', 'publish race'] as const) {
    test(`a ${mode} share publishes only a validated page of its selected items`, async () => {
        const copyId = 'comp_00000000000000000000000003';
        const source = { ...SOURCE, version: 'cv_00000000000000000000000000000061' };
        const select = { intent: { select: { country: 'KEN' }, window: { start: '2021' } } };
        // The API refuses an empty title on a create, so the copy is sent without it.
        const original = {
            ...COMPONENT,
            id: ITEM,
            kind: 'line',
            title: '',
            revision: 3,
            source,
            select,
        };
        const live = mode === 'live';
        let copy: Record<string, unknown> | undefined;
        let phase = 'draft';
        const writes: unknown[] = [];
        const withdrawn: string[] = [];
        const fetchImpl: typeof fetch = async (input, init) => {
            const url = new URL(String(input));
            const method = init?.method ?? 'GET';
            assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer owner');

            if (method === 'POST') {
                const body = JSON.parse(String(init?.body));
                writes.push(body);
                if (body.kind === 'line') {
                    copy = {
                        ...original,
                        title: undefined,
                        ...served(body),
                        id: copyId,
                        revision: 1,
                    };
                    return componentJson(copy, { status: 201 });
                }
                return componentJson({ ...PAYLOAD, ...body }, { status: 201 });
            }

            if (method === 'DELETE') {
                withdrawn.push(url.pathname.split('/').at(-1)!);

                return new Response(null, {
                    status: 204,
                    headers: { 'cache-control': CACHE.noStore },
                });
            }

            if (url.pathname.endsWith(copyId)) return componentJson(copy);

            if (url.pathname.endsWith(ITEM)) {
                assert.equal(method, 'GET');
                return componentJson(original);
            }

            assert.ok(url.pathname.endsWith(ID));
            if (method === 'PATCH') {
                const patch = JSON.parse(String(init?.body));
                writes.push(patch);
                assert.equal(
                    new Headers(init?.headers).get('if-match'),
                    `"${Buffer.from(phase).toString('hex')}"`,
                );
                phase = patch.fix ? 'frozen' : 'published';
                // A stored PATCH may answer 204 with its ETag and no body; the share counts it done.
                return new Response(null, {
                    status: 204,
                    headers: {
                        etag: `"${Buffer.from(phase).toString('hex')}"`,
                        'cache-control': CACHE.componentWrite,
                    },
                });
            }

            const frozen = phase === 'frozen';
            const expanded = url.searchParams.get('expand') === 'items';
            const pageRevision = frozen ? (mode === 'publish race' && !expanded ? 3 : 2) : 1;
            const item = frozen && mode === 'same-frame edit' ? { ...copy, revision: 2 } : copy;
            return componentJson(
                {
                    ...PAYLOAD,
                    title: 'Share',
                    published: false,
                    revision: pageRevision,
                    items: expanded ? [item] : [copyId],
                    live: !frozen,
                },
                { headers: { etag: `"${Buffer.from(phase).toString('hex')}"` } },
            );
        };
        const result = createComponentShare(
            { base: APIS, fetch: fetchImpl },
            {
                kind: 'canvas',
                title: 'Share',
                cards: [{ component_id: ITEM, revision: 3 }],
                latest: live,
            },
            'owner',
            { action: 'share-one', listed: true },
        );

        if (mode === 'same-frame edit' || mode === 'publish race') {
            await assert.rejects(result, { code: 'edit_conflict' });
            assert.deepEqual(withdrawn.toSorted(), [ID, copyId]);
        } else {
            assert.deepEqual(await result, { id: ID });
            assert.deepEqual(withdrawn, []);
        }

        assert.deepEqual(writes, [
            {
                kind: 'line',
                published: true,
                source: {
                    dataset: 'spec_00000000000000000000000000000061',
                    ...(live ? {} : { version: 'cv_00000000000000000000000000000061' }),
                },
                select,
            },
            { kind: 'page', published: false, title: 'Share', items: [copyId] },
            ...(live ? [] : [{ fix: true, require_snapshot: true }]),
            ...(mode === 'same-frame edit' || mode === 'publish race'
                ? []
                : [{ published: true, listed: true }]),
        ]);
    });
}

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
    let page = { ...PAYLOAD, items: [card] };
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
                    return componentJson(page);
                },
            },
            ID,
            url.searchParams,
            async () => {
                calls++;
                return `https://developmentfinance.org/s/${ID}`;
            },
        );
    const exported = await read();
    assert.equal(exported.status, 200);
    assert.equal(exported.headers.get('cache-control'), 'no-store');
    assert.equal(
        exported.headers.get('link'),
        `<https://developmentfinance.org/s/${ID}>; rel="cite-as"`,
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

test('validating a full canvas bounds concurrent reads and keeps the selected order', async () => {
    const ids = Array.from(
        { length: 24 },
        (_, index) => `comp_${String(index + 10).padStart(26, '0')}`,
    );
    const cards = ids.map((id) => ({
        ...COMPONENT,
        id,
        kind: 'line',
        source: SOURCE,
    }));
    let inFlight = 0;
    let peak = 0;
    let reads = 0;
    const backend = {
        base: APIS,
        fetch: async (target: string | URL | Request, init?: RequestInit) => {
            const url = new URL(String(target));
            if (init?.method === 'POST') {
                assert.deepEqual(JSON.parse(String(init.body)).items, ids);
                assert.equal(reads, ids.length);
                return componentJson({ ...PAYLOAD, published: false, items: ids }, { status: 201 });
            }
            if (init?.method === 'PATCH') {
                assert.deepEqual(JSON.parse(String(init.body)), { published: true });
                return componentJson({ ...PAYLOAD, items: ids });
            }
            if (url.pathname.endsWith(ID)) {
                return componentJson(
                    {
                        ...PAYLOAD,
                        published: false,
                        title: 'Share',
                        items: url.searchParams.has('expand') ? cards : ids,
                    },
                    { headers: { etag: '"70616765"' } },
                );
            }
            const card = cards.find(({ id }) => url.pathname.endsWith(id));
            assert.ok(card);
            inFlight++;
            peak = Math.max(peak, inFlight);
            await setImmediate();
            inFlight--;
            reads++;
            return componentJson(card);
        },
    };

    const result = await createComponentShare(
        backend,
        {
            kind: 'canvas',
            title: 'Share',
            latest: true,
            cards: ids.map((component_id) => ({ component_id, revision: 1 })),
        },
        'owner',
        { action: 'share-one' },
    );

    assert.equal(result.id, ID);
    assert.equal(reads, 24);
    assert.equal(peak, 3);
});
