import assert from 'node:assert/strict';
import test, { beforeEach } from 'node:test';

// Before shareData.ts, which loads next/cache and `@/` paths.
import { nextCache } from '../../test/nextCacheStub.ts';
import '../../test/serverModules.ts';
import { readShare, type ShareRecord, type SharesBackend } from '../../chat/apisShares.ts';
import type { SavedConversation } from '../../chat/history.ts';
import { studioShareBody } from '../../chat/sharePayload.ts';
import { savedCanvasWidgetsOf } from '../../chat/canvas.ts';
import type { ChartWidget, Widget } from '../../chat/widgets.ts';
import { type Component, componentOf } from '../../components/client.ts';
import type { LibraryCardCite } from '../../library/artifact.ts';
import { drawSlotCard } from '../../share/cardLoad.ts';
import { COMPONENT_BASE, storeFetches } from '../../test/contractBodies.ts';
import { contractExempt } from '../../test/contractReplies.ts';
import { etagReply } from '../../test/etagReply.ts';
import { sharedCardAddress } from '../cardDownload.ts';
import { cardsToFill, dataCardsOf, refreshLiveCards } from '../liveCards.ts';
import { readRecordView } from '../slotCards.ts';
import { valuesTable } from '../widgets.ts';
import { cachedShareCards } from '../../share/cachedReads.ts';
import { largeSlotRead } from '../../share/test/fixtures/largeCard.ts';
import { DATASET_FRAME, MOVED_FRAME, slotRead } from './fixtures/component-read.ts';
import describedChart from './fixtures/descriptions/envelope-line-chart-described.json' with { type: 'json' };

const { disclosureOfView, shareCsvAlias } = await import('../shareData.ts');
const { libraryCsvResponse, libraryPageData } = await import('../../library/chartData.ts');
const { embedFallbackResponse } = await import('../embedFallback.ts');
const { citableAddress } = await import('../../library/citableAddress.ts');
const { SITE_ORIGIN } = await import('../../site.ts');

type Frame = { spec_id: string; content_version: string };

const SHARE = 'Ab3dEf7h';
const SHARE_PATH = `/internal/presentation/shares/${SHARE}`;
const CARD = { component_id: 'cmp_test0000', revision: 2 };
const LEAD = 'Health expenditure per capita was highest for Niger in 2023.';

beforeEach(nextCache.clear);

// dfo-apis' read of a slot whose bar chart plots Kenya at `value` in 2023,
// drawn on `frame`: card `card`'s, and `component` in place of the chart.
const slotBody = (
    value: number,
    frame: Frame,
    {
        card = CARD,
        component = {
            ...describedChart.component,
            type: 'bar_chart',
            category_axis: { mode: 'entity', category_dimension: 'country', period: '2023' },
            series: [{ label: 'Kenya', unit: 'USD', points: [{ period: '2023', value }] }],
        },
    }: { card?: typeof CARD; component?: Record<string, unknown> } = {},
) => {
    const body = slotRead(card.component_id, card.revision, DATASET_FRAME, frame);

    return {
        ...body,
        resolved_payload: {
            ...body.resolved_payload,
            component,
            description: {
                ...describedChart.description,
                lead: LEAD,
                about: {
                    measure: { label: 'health expenditure per capita', definition: null },
                    drawn: {
                        dimensions: [
                            {
                                property: { ref: 'observationAbout', label: 'country' },
                                count: 1,
                                of: 1,
                                values: [{ ref: 'country/KEN', label: 'Kenya', value }],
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

const rowAt = (value: number) => [{ series: 'Kenya', period: '2023', value, unit: 'USD' }];

// A payload card of `kind` that slot `slot` (from 1) draws.
const slotted = (id: string, slot: number, kind = 'chart') => ({
    kind,
    id,
    turn: 1,
    chartType: 'bar',
    slot: slot - 1,
});

// A stored chart with its values, as a snapshot's payload keeps a card with
// no ref: the slot read's card drawn into the payload.
const stored = (id: string, value: number): Widget & { turn: number } => {
    const widget = drawSlotCard(
        { kind: 'chart', id, chartType: 'bar', title: '', categories: [], series: [] },
        slotBody(value, DATASET_FRAME),
    );

    assert.ok(widget);

    return { ...widget, turn: 1 };
};

const recordOf = ({
    kind = 'canvas',
    mode = 'snapshot',
    slots = [1],
    frame = DATASET_FRAME,
    widgets = [slotted('c1', 1)],
    payload,
}: {
    kind?: ShareRecord['kind'];
    mode?: ShareRecord['mode'];
    slots?: number[];
    frame?: Frame;
    widgets?: unknown[];
    payload?: Record<string, unknown> | null;
} = {}): ShareRecord => ({
    id: SHARE,
    kind,
    mode,
    title: 'Health spending',
    revision: 1,
    slots: slots.map((slot) => ({ slot, card: { ...CARD, frame } })),
    payload:
        payload === undefined
            ? { title: 'Health spending', pinnedIds: [], removedIds: [], widgets }
            : payload,
    createdAt: '2026-11-28T00:00:00Z',
});

/** A dfo-apis holding `state.record`, whose slots answer `state.reply`, which
 *  receives the read's signal, and every slot card URL it was asked, counted
 *  at the fetch. A slot reply carries an ETag, and a read naming it is
 *  answered 304 and listed in `confirmed`, not in `asked`. */
const apisOf = (state: {
    record: ShareRecord;
    reply: (slot: number, signal: AbortSignal | undefined) => Response | Promise<Response>;
}) => {
    const asked: string[] = [];
    const confirmed: string[] = [];
    const shares: SharesBackend = {
        base: 'https://apis.example',
        nameCaller: () => {},
        ...storeFetches(async (input, init) => {
            const url = new URL(String(input));

            if (url.pathname === SHARE_PATH) {
                const { createdAt, ...rest } = state.record;

                return Response.json({ ...rest, revision: 1, created_at: createdAt });
            }

            if (url.pathname === `${SHARE_PATH}/history`) {
                return Response.json({ id: SHARE, served: [] });
            }

            const [, n] = /\/slots\/(\d+)$/.exec(url.pathname) ?? [];

            assert.ok(n, `unexpected read ${url.pathname}`);

            const read = `${url.pathname}${url.search}`;
            const known = new Headers(init?.headers).get('if-none-match');

            if (!known) {
                asked.push(read);
            }

            const reply = await etagReply(
                init,
                await state.reply(Number(n), init?.signal ?? undefined),
            );

            if (known) {
                (reply.status === 304 ? confirmed : asked).push(read);
            }

            return reply;
        }),
    };

    return { deps: { shares }, asked, confirmed };
};

// The /s page's view and data section for `record`, as the page builds
// them.
const pageOf = async (
    deps: { shares: SharesBackend },
    record: ShareRecord,
    options: {
        deadlineMs?: number;
        fillMs?: number;
        waitUntil?: (pending: Promise<unknown>) => void;
    } = {},
) => {
    const view = await readRecordView(deps, record, { ...options, readLive: true });

    return { view, section: disclosureOfView(record, view) };
};

const pageSection = async (deps: { shares: SharesBackend }, record: ShareRecord) =>
    (await pageOf(deps, record)).section;

// The cards the page's Studio asks the refresh route for in the browser
// (`useLiveCards`, over the canvas Studio builds from the view), counted at
// the browser's fetch.
const browserReads = async (view: Awaited<ReturnType<typeof pageOf>>['view']) => {
    const asked: string[] = [];
    const fill = cardsToFill(view, savedCanvasWidgetsOf(view.saved));

    await refreshLiveCards(
        {
            ...storeFetches(async (input) => {
                asked.push(String(input));

                return Response.json({ status: 'error', code: 'not_found' }, { status: 404 });
            }),
        },
        {
            shareId: SHARE,
            cardIds: fill?.cardIds ?? [],
            slots: view.slots,
            pins: view.pins,
            signal: new AbortController().signal,
            onSettled: () => {},
        },
    );

    return asked;
};

const pinnedCsv = (slot: number, frame: Frame, card = CARD) =>
    `/s/${SHARE}/data.csv?${new URLSearchParams({
        slot: String(slot),
        component_id: card.component_id,
        revision: String(card.revision),
        ...frame,
    })}`;

test("a share switched to a snapshot discloses its pinned frame's values, never the live entry's", async (t) => {
    t.mock.method(console, 'error', () => {});

    const state = {
        record: recordOf({ mode: 'live' }),
        reply: (): Response => Response.json(slotBody(1, DATASET_FRAME)),
    };
    const { deps } = apisOf(state);

    // Control: the live section shows F1's value 1, its link pinned to F1.
    const live = await pageSection(deps, state.record);

    assert.deepEqual(
        live.map(({ rows, csvHref }) => [rows, csvHref]),
        [[rowAt(1), pinnedCsv(1, DATASET_FRAME)]],
    );

    // The share becomes a snapshot pinning F2, which its slot serves.
    state.record = recordOf({ frame: MOVED_FRAME });
    state.reply = () => Response.json(slotBody(2, MOVED_FRAME));

    assert.deepEqual(
        (await pageSection(deps, state.record)).map(({ rows, csvHref }) => [rows, csvHref]),
        [[rowAt(2), pinnedCsv(1, MOVED_FRAME)]],
    );

    // A slot still answering F1 under the snapshot record draws nothing,
    // read past the F2 entry the view above stored.
    nextCache.clear();
    state.reply = () => Response.json(slotBody(1, DATASET_FRAME));

    assert.deepEqual(await pageSection(deps, state.record), []);
});

// A page reads its slots through the cache, so a second view within the
// cache's period only confirms each card, live or snapshot.
for (const mode of ['snapshot', 'live'] as const) {
    test(`a cold 20-card ${mode} page reads each slot once on the server and none in the browser`, async () => {
        const ids = Array.from({ length: 20 }, (_, n) => n + 1);
        const record = recordOf({
            mode,
            slots: ids,
            widgets: ids.map((slot) => slotted(`c${slot}`, slot)),
        });
        const { deps, asked, confirmed } = apisOf({
            record,
            reply: () => Response.json(slotBody(1, DATASET_FRAME)),
        });
        const { view, section } = await pageOf(deps, record);

        assert.equal(section.length, 20);
        assert.equal(asked.length, 20);
        assert.equal(new Set(asked).size, 20);
        assert.deepEqual(await browserReads(view), []);
        assert.deepEqual(view.drawn, mode === 'live' ? section.map(({ id }) => id) : []);

        const second = await pageOf(deps, record);

        assert.equal(asked.length, 20);
        assert.deepEqual(confirmed.toSorted(), asked.toSorted());
        assert.deepEqual(second.section, section);
        assert.deepEqual(second.view.saved.widgets, view.saved.widgets);
        assert.deepEqual(await browserReads(second.view), []);
    });
}

// A saved conversation of two charts with their values and a note.
const conversation = (): SavedConversation =>
    ({
        id: 'conv-1',
        sessionId: 'session-1',
        title: 'Health spending',
        updatedAt: 1,
        messages: [],
        turnCount: 1,
        pinnedIds: [],
        removedIds: [],
        widgets: [
            { ...stored('first', 1), ref: CARD },
            { kind: 'text', id: 'note', turn: 1, title: 'Why', body: 'Words' },
            { ...stored('second', 2), ref: CARD },
        ],
    }) as unknown as SavedConversation;

test('a stored conversation share discloses each data card from its payload, with no slot read', async () => {
    const body = studioShareBody({
        saved: conversation(),
        kind: 'conversation',
        mode: 'snapshot',
        // Every card stored, as a conversation share made before they held slots.
        maxSlots: 0,
    });

    assert.ok('payload' in body);
    assert.deepEqual(body.cards, []);

    const record = recordOf({ kind: 'conversation', slots: [], payload: body.payload });
    const { deps, asked } = apisOf({
        record,
        reply: () => assert.fail('a stored card reads no slot'),
    });
    const section = await pageSection(deps, record);

    assert.deepEqual(
        section.map(({ id, rows, sourceLine, csvHref }) => [id, rows, sourceLine, csvHref]),
        [
            ['first', rowAt(1), 'Source: World Development Indicators (CC BY 4.0).', null],
            ['second', rowAt(2), 'Source: World Development Indicators (CC BY 4.0).', null],
        ],
    );
    assert.deepEqual(asked, []);
});

const storedConversationRecord = () => {
    const body = studioShareBody({
        saved: conversation(),
        kind: 'conversation',
        mode: 'snapshot',
        // Every card stored, as a conversation share made before they held slots.
        maxSlots: 0,
    });

    assert.ok('payload' in body);

    return recordOf({ kind: 'conversation', slots: [], payload: body.payload });
};

// Each share's section discloses exactly the data cards its Studio draws.
for (const [label, record, ids] of [
    ['a stored conversation share', storedConversationRecord(), ['first', 'second']],
    [
        'a canvas',
        recordOf({
            slots: [1, 2],
            widgets: [
                slotted('c1', 1),
                { kind: 'text', id: 'n1', turn: 1, title: 'Mine', body: 'Words' },
                slotted('c2', 2),
            ],
        }),
        ['c1', 'c2'],
    ],
    ['a card share', recordOf({ kind: 'card' }), ['c1']],
    // A card share shows its first card alone.
    [
        'a two-slot SDK card share',
        recordOf({ kind: 'card', slots: [1, 2], payload: null }),
        ['slot-1'],
    ],
    [
        'a canvas with a removed card',
        recordOf({
            payload: {
                title: 'Health spending',
                pinnedIds: [],
                removedIds: ['gone'],
                widgets: [slotted('c1', 1), stored('gone', 3)],
            },
        }),
        ['c1'],
    ],
    [
        'a snapshot canvas with a stored card',
        recordOf({ widgets: [slotted('c1', 1), stored('kept', 3)] }),
        ['c1', 'kept'],
    ],
] as const) {
    test(`${label} discloses the data cards its Studio draws`, async () => {
        const { deps } = apisOf({ record, reply: () => Response.json(slotBody(1, DATASET_FRAME)) });
        const view = await readRecordView(deps, record);
        const section = disclosureOfView(record, view);

        assert.deepEqual(
            section.map(({ id }) => id),
            dataCardsOf(view.saved).map(({ id }) => id),
        );
        assert.deepEqual(
            section.map(({ id }) => id),
            ids,
        );
    });
}

test('a stored card discloses its table with no CSV link or download beside a slotted card linked to its pin', async () => {
    const record = recordOf({ widgets: [slotted('c1', 1), stored('kept', 3)] });
    const { deps } = apisOf({ record, reply: () => Response.json(slotBody(1, DATASET_FRAME)) });
    const section = await pageSection(deps, record);

    assert.deepEqual(
        section.map(({ id, rows, csvHref }) => [id, rows, csvHref]),
        [
            ['c1', rowAt(1), pinnedCsv(1, DATASET_FRAME)],
            ['kept', rowAt(3), null],
        ],
    );
    // The slotted card's download reads the card and frame its link pins.
    assert.deepEqual(
        section.map(({ address, download }) => [
            download?.kind,
            download?.ref,
            download?.shared === address,
        ]),
        [
            ['chart', CARD, true],
            [undefined, undefined, false],
        ],
    );
});

// A live share of a quick card and a slow one, whose slot answers after
// `slow`, and the page as it renders with a 20 ms deadline, its late reads
// handed to `waitUntil` collected in `pending`.
const lateLive = (slow: (signal: AbortSignal | undefined) => Promise<Response>) => {
    const record = recordOf({
        mode: 'live',
        slots: [1, 2],
        widgets: [slotted('quick', 1), slotted('slow', 2)],
    });
    const apis = apisOf({
        record,
        reply: (n, signal) => (n === 2 ? slow(signal) : Response.json(slotBody(n, DATASET_FRAME))),
    });
    const pending: Promise<unknown>[] = [];
    const render = (fillMs = 5_000) =>
        pageOf(apis.deps, record, {
            deadlineMs: 20,
            fillMs,
            waitUntil: (late) => pending.push(late),
        });

    return { ...apis, pending, render };
};

test('a live card read that misses the page fills the cache, so the next view draws it with no full read', async (t) => {
    const warn = t.mock.method(console, 'warn', () => {});
    const { asked, pending, render } = lateLive(async () => {
        await new Promise((resolve) => setTimeout(resolve, 60));

        return Response.json(slotBody(2, DATASET_FRAME));
    });
    const first = await render();

    assert.deepEqual(
        first.section.map(({ id }) => id),
        ['quick'],
    );
    assert.deepEqual(first.view.drawn, ['quick']);
    // The drawn card names the card and frame it was drawn from, so its
    // download serves that frame; the late card reads the slot's current
    // card, with no pin.
    assert.equal(first.view.pins, undefined);
    assert.deepEqual(sharedCardAddress(first.view, 'quick')?.pin, {
        card: CARD,
        frame: DATASET_FRAME,
    });
    assert.deepEqual(
        warn.mock.calls.map(({ arguments: [, fields] }) => [fields?.slot, fields?.error]),
        [[2, 'page_deadline']],
    );
    assert.deepEqual(await browserReads(first.view), [
        `/api/share/${SHARE}/cards/slow/refresh?slot=2`,
    ]);

    await Promise.all(pending);

    const second = await render();

    assert.deepEqual(
        second.section.map(({ id, rows }) => [id, rows]),
        [
            ['quick', rowAt(1)],
            ['slow', rowAt(2)],
        ],
    );
    assert.deepEqual(second.view.drawn, ['quick', 'slow']);
    assert.deepEqual(await browserReads(second.view), []);
    // Each slot was read in full once.
    assert.equal(asked.length, 2);
});

test('a late live card read stops at the fill deadline and fills nothing', async (t) => {
    const warn = t.mock.method(console, 'warn', () => {});
    const error = t.mock.method(console, 'error', () => {});
    let aborted = 0;
    const { asked, pending, render } = lateLive(
        (signal) =>
            new Promise((_, reject) => {
                signal?.addEventListener('abort', () => {
                    aborted += 1;
                    reject(signal.reason);
                });
            }),
    );
    const started = performance.now();
    const first = await render(60);

    assert.deepEqual(first.view.drawn, ['quick']);

    await Promise.all(pending);

    // Stopped by the 60 ms fill deadline, well before any call's own.
    assert.equal(aborted, 1);
    assert.ok(performance.now() - started < 1_000);
    assert.deepEqual(
        [...warn.mock.calls, ...error.mock.calls].map(({ arguments: [, fields] }) => [
            fields?.slot,
            fields?.error,
        ]),
        [
            [2, 'page_deadline'],
            [2, 'backend_timeout'],
        ],
    );

    // Nothing was stored for the slow slot, so the next view reads it again.
    await render(60);
    await Promise.all(pending);

    assert.equal(asked.filter((path) => path.endsWith('/slots/2')).length, 2);
});

test("a live card's CSV link names the card and frame its slot served", async () => {
    // The live slot moved to revision 3 on a newer frame than the record names.
    const served = { component_id: CARD.component_id, revision: 3 };
    const record = recordOf({ mode: 'live' });
    const { deps } = apisOf({
        record,
        reply: () => Response.json(slotBody(1, MOVED_FRAME, { card: served })),
    });

    assert.deepEqual(
        (await pageSection(deps, record)).map(({ rows, csvHref }) => [rows, csvHref]),
        [[rowAt(1), pinnedCsv(1, MOVED_FRAME, served)]],
    );
});

test('a live card whose slot draws nothing is settled on the page and read by no browser', async () => {
    const record = recordOf({
        mode: 'live',
        slots: [1, 2],
        widgets: [slotted('c1', 1), slotted('c2', 2)],
    });
    const { deps } = apisOf({
        record,
        reply: (n) =>
            Response.json(
                n === 1
                    ? slotBody(1, DATASET_FRAME)
                    : slotBody(2, DATASET_FRAME, {
                          component: { ...describedChart.component, type: 'bar_chart', series: [] },
                      }),
            ),
    });
    const { view, section } = await pageOf(deps, record);

    assert.deepEqual(
        section.map(({ id }) => id),
        ['c1'],
    );
    assert.deepEqual([view.drawn, view.unreadable], [['c1'], ['c2']]);
    assert.deepEqual(await browserReads(view), []);
});

// A key number as dfo-apis serves a stat card, with `change` when given.
const statCard = (change?: Record<string, unknown>) => ({
    type: 'stat_card',
    title: describedChart.component.title,
    value: 91.127,
    label: 'Kenya',
    period: '2023',
    unit: 'USD',
    ...(change ? { change } : {}),
});

for (const [label, change, note] of [
    ['with no change says nothing beside its CSV link', undefined, false],
    [
        "with a change says its file holds the change's periods",
        { derivation: 'difference', basis: ['2019', '2023'], value: 12.5 },
        true,
    ],
] as const) {
    test(`a key number ${label}`, async () => {
        const record = recordOf({ widgets: [slotted('k1', 1, 'key_number')] });
        const { deps } = apisOf({
            record,
            reply: () => Response.json(slotBody(1, DATASET_FRAME, { component: statCard(change) })),
        });
        const [card] = await pageSection(deps, record);

        assert.ok(card);
        assert.deepEqual(
            [card.rows.map(({ period }) => period), card.csvHref, card.fileNote !== null],
            [['2023'], pinnedCsv(1, DATASET_FRAME), note],
        );
    });
}

test('a stored card whose data cannot be read is logged and left out, and the others stand', async (t) => {
    const error = t.mock.method(console, 'error', () => {});
    const malformed = {
        kind: 'chart',
        id: 'bad',
        turn: 1,
        chartType: 'bar',
        title: '',
        categories: [],
        series: [],
        data: {},
    };
    const record = recordOf({ widgets: [slotted('c1', 1), malformed, stored('kept', 3)] });
    const { deps } = apisOf({ record, reply: () => Response.json(slotBody(1, DATASET_FRAME)) });

    assert.deepEqual(
        (await pageSection(deps, record)).map(({ id }) => id),
        ['c1', 'kept'],
    );
    assert.deepEqual(
        error.mock.calls.map(({ arguments: [event, fields] }) => [event, fields?.card]),
        [['share_chart_data_failed', 'bad']],
    );
});

test('a refused live card is logged with its code and status', async (t) => {
    const error = t.mock.method(console, 'error', () => {});
    const record = recordOf({ mode: 'live' });
    const { deps } = apisOf({
        record,
        reply: () => Response.json({ code: 'not_found', retryable: false }, { status: 404 }),
    });

    assert.deepEqual(await pageSection(deps, record), []);
    assert.deepEqual(
        error.mock.calls.map(({ arguments: [, fields] }) => [fields?.error, fields?.status]),
        [['not_found', 404]],
    );
});

const ORIGIN = 'https://dev.example';

// The card a named slot read pins, as dfo-apis draws it on the pinned frame
// with value 1.
const pinnedCard = (query: URLSearchParams) =>
    Response.json(
        slotBody(
            1,
            {
                spec_id: query.get('spec_id') ?? '',
                content_version: query.get('content_version') ?? '',
            },
            {
                card: {
                    component_id: query.get('component_id') ?? '',
                    revision: Number(query.get('revision')),
                },
            },
        ),
    );

// A dfo-apis holding `record` (none for null), whose slot card route answers
// `card` and slot data route `file`, and the slot reads it was sent.
const csvApis = (
    record: ShareRecord | null,
    {
        card = pinnedCard,
        file = csvFile,
    }: { card?: (query: URLSearchParams) => Response; file?: () => Response } = {},
) => {
    const reads: string[] = [];
    const shares: SharesBackend = {
        base: 'https://apis.example',
        nameCaller: () => {},
        ...storeFetches(async (input) => {
            const url = new URL(String(input));
            const gone = () => Response.json({ code: 'not_found' }, { status: 404 });

            if (url.pathname === SHARE_PATH) {
                if (!record) {
                    return gone();
                }

                const { createdAt, ...rest } = record;

                return Response.json({ ...rest, revision: 1, created_at: createdAt });
            }

            reads.push(`${url.pathname.replace(SHARE_PATH, '')}${url.search}`);

            const data = /^\/slots\/\d+(\/data)?$/.exec(url.pathname.replace(SHARE_PATH, ''));

            assert.ok(data, url.pathname);

            if (!record) {
                return gone();
            }

            return data[1] ? file() : card(url.searchParams);
        }),
    };

    return { deps: { shares }, reads };
};

const csvFile = () =>
    new Response('country,period,value\r\nKenya,2023,1\r\n', {
        headers: {
            'content-type': 'text/csv; charset=utf-8',
            'content-disposition': 'attachment; filename="health.csv"',
        },
    });

const pinQuery = (card = CARD) =>
    new URLSearchParams({
        component_id: card.component_id,
        revision: String(card.revision),
        ...DATASET_FRAME,
    }).toString();

const csvRequest = (query: string, headers: Record<string, string> = {}) =>
    new Request(`${ORIGIN}/s/${SHARE}/data.csv?${query}`, { headers });

const OTHER_CARD = { component_id: 'cmp_new00000', revision: 3 };

for (const [label, mode, query, reads] of [
    [
        "a snapshot slot's current frame",
        'snapshot',
        'slot=1',
        ['/slots/1/data?format=csv&bundle=false'],
    ],
    // A pinned request loads the card on its pin before it reads the file.
    [
        'the pin a snapshot link names',
        'snapshot',
        `slot=1&${pinQuery()}`,
        [`/slots/1?${pinQuery()}`, `/slots/1/data?format=csv&bundle=false&${pinQuery()}`],
    ],
    // A live slot can move to a newer card, so dfo-apis judges the pin.
    [
        "a live link's pin of another card",
        'live',
        `slot=1&${pinQuery(OTHER_CARD)}`,
        [
            `/slots/1?${pinQuery(OTHER_CARD)}`,
            `/slots/1/data?format=csv&bundle=false&${pinQuery(OTHER_CARD)}`,
        ],
    ],
] as const) {
    test(`the CSV alias serves the unbundled CSV on ${label}`, async () => {
        const apis = csvApis(recordOf({ mode }));
        // The citable address is looked up before the file is read, so the
        // two run at once.
        let readsAtLookup: number | null = null;
        const response = await shareCsvAlias(apis.deps, SHARE, csvRequest(query), async () => {
            readsAtLookup = apis.reads.length;

            return citableAddress(SHARE, null);
        });

        assert.equal(response.status, 200);
        assert.deepEqual(
            ['content-type', 'content-disposition', 'cache-control'].map((name) =>
                response.headers.get(name),
            ),
            ['text/csv; charset=utf-8', 'attachment; filename="health.csv"', 'no-store'],
        );
        assert.equal(await response.text(), 'country,period,value\r\nKenya,2023,1\r\n');
        assert.deepEqual(apis.reads, reads);
        assert.equal(readsAtLookup, 0);
    });
}

const LIBRARY = { slug: 'health-spending', shareId: SHARE };

// Each CSV route's `Link: rel="cite-as"` header, for a share a published
// artifact holds (`slug`) or none holds (null), as the route handlers pass
// `citableAddress`. The share route's request arrives on a forwarded
// development host, which the address leaves out.
for (const { route, slug, link } of [
    {
        route: 'share',
        slug: null,
        link: `<${new URL(`/s/${SHARE}`, SITE_ORIGIN).href}>; rel="cite-as"`,
    },
    {
        route: 'share',
        slug: 'health-spending',
        link: `<${new URL('/library/health-spending', SITE_ORIGIN).href}>; rel="cite-as"`,
    },
    {
        route: 'library',
        slug: 'health-spending',
        link: `<${new URL('/library/health-spending', SITE_ORIGIN).href}>; rel="cite-as"`,
    },
    // An admin's preview of a closed Library cites the share's page.
    {
        route: 'library',
        slug: null,
        link: `<${new URL(`/s/${SHARE}`, SITE_ORIGIN).href}>; rel="cite-as"`,
    },
] as const) {
    test(`the ${route} CSV route cites ${slug ? 'the Library page' : 'the share page'}`, async () => {
        nextCache.clear();

        const { deps } = csvApis(recordOf());
        const citeAs = citableAddress(SHARE, slug);
        const response =
            route === 'share'
                ? await shareCsvAlias(
                      deps,
                      SHARE,
                      new Request(`http://10.0.0.7:8080/s/${SHARE}/data.csv?slot=1&${pinQuery()}`, {
                          headers: {
                              host: '10.0.0.7:8080',
                              'x-forwarded-host': 'dev.example',
                              'x-forwarded-proto': 'https',
                          },
                      }),
                      async () => citeAs,
                  )
                : await libraryCsvResponse(
                      deps.shares,
                      LIBRARY,
                      new URLSearchParams(`card=c1&${pinQuery()}`),
                      { open: true, citeAs },
                  );

        assert.equal(response.status, 200);
        assert.equal(response.headers.get('link'), link);
    });
}

const refusal =
    (status: number, code: string, headers: Record<string, string> = {}) =>
    () =>
        Response.json({ code, retryable: status === 429 }, { status, headers });

// A slot card whose values make no rows.
const rowless = () =>
    Response.json(
        slotBody(1, DATASET_FRAME, {
            component: {
                ...describedChart.component,
                type: 'bar_chart',
                category_axis: { mode: 'entity', category_dimension: 'country', period: '2023' },
                series: [],
            },
        }),
    );

// Slot 1's card, and slot 2's, which a card share does not show.
const twoSlotCard = () =>
    recordOf({ kind: 'card', slots: [1, 2], widgets: [slotted('c1', 1), slotted('c2', 2)] });

// The share route's answer when dfo-apis refuses an unpinned slot's file.
for (const [label, file, status, code] of [
    ["dfo-apis' 410 for a dropped frame", refusal(410, 'frame_expired'), 410, 'frame_expired'],
    ["dfo-apis' 404 for an empty slot", refusal(404, 'not_found'), 404, 'not_found'],
] as const) {
    test(`the CSV alias answers ${label} on an unpinned slot with ${status} ${code}`, async () => {
        const { deps, reads } = csvApis(recordOf(), {
            card: () => assert.fail('no card is read'),
            file,
        });
        const response = await shareCsvAlias(deps, SHARE, csvRequest('slot=1'), async () =>
            citableAddress(SHARE, null),
        );

        assert.deepEqual(
            [response.status, (await response.json()).code, response.headers.get('link'), reads],
            [status, code, null, ['/slots/1/data?format=csv&bundle=false']],
        );
    });
}

// A request the route refuses on its own reads neither the file nor the
// citable address, whose lookup pool share pages and embeds share.
for (const [label, id, query, status, code] of [
    ['no slot', SHARE, '', 404, 'not_found'],
    ['slot 0', SHARE, 'slot=0', 404, 'not_found'],
    ['a slot that is not a number', SHARE, 'slot=two', 404, 'not_found'],
    ['a malformed share id', 'not-an-id', 'slot=1', 404, 'not_found'],
    [
        'a pin missing its frame',
        SHARE,
        'slot=1&component_id=cmp_10000000&revision=1',
        400,
        'request_invalid',
    ],
] as const) {
    test(`the CSV alias answers ${label} with ${status} ${code} and no read`, async () => {
        const shares: SharesBackend = {
            base: 'https://apis.example',
            nameCaller: () => {},
            ...storeFetches(async (input) => assert.fail(`no read: ${String(input)}`)),
        };
        const response = await shareCsvAlias(
            { shares },
            id,
            new Request(`${ORIGIN}/s/${id}/data.csv?${query}`),
            () => assert.fail('a refused request reads no address'),
        );

        assert.deepEqual([response.status, (await response.json()).code], [status, code]);
    });
}

test('a pin on a missing or malformed share id stores no share entry', async () => {
    for (const id of [SHARE, 'not-an-id']) {
        const fetched: string[] = [];
        const { deps } = csvApis(null);
        const counted: SharesBackend = {
            ...deps.shares,
            ...storeFetches((input, init) => {
                fetched.push(new URL(String(input)).pathname);

                return deps.shares.fetch(input, init);
            }),
        };
        const response = await shareCsvAlias(
            { shares: counted },
            id,
            new Request(`${ORIGIN}/s/${id}/data.csv?slot=1&${pinQuery()}`),
            async () => citableAddress(SHARE, null),
        );

        assert.equal(response.status, 404, id);
        assert.deepEqual(
            [...nextCache.stored.keys()].filter((key) => key.includes('library-share-cards')),
            [],
            id,
        );
        assert.deepEqual(fetched, id === SHARE ? [SHARE_PATH] : [], id);
    }
});

type Case = {
    label: string;
    record: ShareRecord | null;
    share: string;
    library: string;
    replies?: Parameters<typeof csvApis>[1];
    answer?: [number, string | null, string | null];
    byRoute?: { share: [number, string | null]; library: [number, string | null] };
};

// Both CSV routes over the same requests, each a request to the share's
// route (`share`, its query) and the Library's (`library`), on a dfo-apis
// holding `record`. A case answers the same status, code and Retry-After on
// both, or `byRoute` names each route's status and code where they differ.
// No case reads a file unless it gives one.
const cases: Case[] = [
    {
        label: 'a request naming no slotted card',
        record: recordOf({ widgets: [stored('s1', 1), slotted('c1', 1)] }),
        share: '',
        library: 'card=s1',
        answer: [404, 'not_found', null],
    },
    // A card share shows its first card alone, so neither route serves a
    // later slot, and neither reads its card.
    {
        label: "a card share's second slot",
        record: twoSlotCard(),
        share: `slot=2&${pinQuery()}`,
        library: `card=c2&${pinQuery()}`,
        replies: { card: () => assert.fail('no card is read') },
        answer: [404, 'not_found', null],
    },
    {
        label: "an unpinned request for a card share's second slot",
        record: twoSlotCard(),
        share: 'slot=2',
        library: 'card=c2',
        replies: { card: () => assert.fail('no card is read') },
        answer: [404, 'not_found', null],
    },
    // The Library serves the cards it can draw, and the share routes check
    // every card the share shows from a slot.
    {
        label: 'a pin on a snapshot card share whose slot recorded no frame',
        record: recordOf({ kind: 'card', frame: null as unknown as Frame }),
        share: `slot=1&${pinQuery()}`,
        library: `card=c1&${pinQuery()}`,
        replies: { card: () => assert.fail('no card is read') },
        byRoute: { share: [404, 'frame_not_served'], library: [404, 'not_found'] },
    },
    {
        label: 'a pin on a live card share whose slot is empty',
        record: { ...recordOf({ kind: 'card', mode: 'live' }), slots: [{ slot: 1, card: null }] },
        share: `slot=1&${pinQuery()}`,
        library: `card=c1&${pinQuery()}`,
        replies: { card: refusal(404, 'not_found') },
        answer: [404, 'not_found', null],
    },
    // A canvas slotted under an older rule serves no card it does not show.
    {
        label: 'a slotted card a canvas no longer shows',
        record: recordOf({
            slots: [1, 2],
            payload: {
                title: 'Health spending',
                pinnedIds: [],
                removedIds: ['c2'],
                widgets: [slotted('c1', 1), slotted('c2', 2)],
            },
        }),
        share: `slot=2&${pinQuery()}`,
        library: `card=c2&${pinQuery()}`,
        replies: { file: csvFile },
        answer: [404, 'not_found', null],
    },
    {
        label: 'a malformed pin',
        record: recordOf(),
        share: `slot=1&${pinQuery().replace('revision=2', 'revision=0')}`,
        library: `card=c1&${pinQuery().replace('revision=2', 'revision=0')}`,
        answer: [400, 'request_invalid', null],
    },
    {
        label: 'a part pin',
        record: recordOf(),
        share: `slot=1&${new URLSearchParams(DATASET_FRAME)}`,
        library: `card=c1&${new URLSearchParams(DATASET_FRAME)}`,
        answer: [400, 'request_invalid', null],
    },
    {
        label: 'a pin on a share dfo-apis does not have',
        record: null,
        share: `slot=1&${pinQuery()}`,
        library: `card=c1&${pinQuery()}`,
        answer: [404, 'not_found', null],
    },
    {
        label: "a snapshot pin of another card than its slot's",
        record: recordOf(),
        share: `slot=1&${pinQuery({ component_id: 'cmp_other000', revision: 2 })}`,
        library: `card=c1&${pinQuery({ component_id: 'cmp_other000', revision: 2 })}`,
        replies: { card: () => assert.fail('no card is read') },
        answer: [404, 'frame_not_served', null],
    },
    {
        label: 'a live pin dfo-apis no longer serves',
        record: recordOf({ mode: 'live' }),
        share: `slot=1&${pinQuery()}`,
        library: `card=c1&${pinQuery()}`,
        replies: { card: refusal(404, 'frame_not_served') },
        answer: [404, 'frame_not_served', null],
    },
    {
        label: 'a pinned card that draws no rows',
        record: recordOf(),
        share: `slot=1&${pinQuery()}`,
        library: `card=c1&${pinQuery()}`,
        replies: { card: rowless },
        answer: [404, 'not_found', null],
    },
    {
        label: 'a pinned load refused under a passed status',
        record: recordOf(),
        share: `slot=1&${pinQuery()}`,
        library: `card=c1&${pinQuery()}`,
        replies: { card: refusal(410, 'frame_expired') },
        answer: [410, 'frame_expired', null],
    },
    {
        label: "a pinned load refused outside dfo-apis' shape",
        record: recordOf(),
        share: `slot=1&${pinQuery()}`,
        library: `card=c1&${pinQuery()}`,
        replies: {
            card: () =>
                contractExempt(Response.json({ not: 'a card' }), 'a body outside the contract'),
        },
        answer: [404, 'not_found', null],
    },
    {
        label: 'a pinned load whose reply cannot be read',
        record: recordOf(),
        share: `slot=1&${pinQuery()}`,
        library: `card=c1&${pinQuery()}`,
        replies: {
            card: () => contractExempt(new Response('<html>Bad gateway</html>'), "a proxy's page"),
        },
        answer: [502, 'backend_invalid', null],
    },
    {
        label: "dfo-apis' 404 for the file",
        record: recordOf(),
        share: `slot=1&${pinQuery()}`,
        library: `card=c1&${pinQuery()}`,
        replies: { file: refusal(404, 'not_found') },
        answer: [404, 'not_found', null],
    },
    {
        label: "dfo-apis' 429 for the file",
        record: recordOf(),
        share: `slot=1&${pinQuery()}`,
        library: `card=c1&${pinQuery()}`,
        replies: { file: refusal(429, 'rate_limited', { 'retry-after': '30' }) },
        answer: [429, 'rate_limited', '30'],
    },
    {
        label: 'a served file',
        record: recordOf(),
        share: `slot=1&${pinQuery()}`,
        library: `card=c1&${pinQuery()}`,
        replies: { file: csvFile },
        answer: [200, null, null],
    },
];

for (const { label, record, share, library, replies = {}, answer, byRoute } of cases) {
    test(`both CSV routes answer ${label} alike, or as their difference names`, async () => {
        const answerOf = async (response: Response) => [
            response.status,
            response.ok ? null : (await response.json()).code,
            response.headers.get('retry-after'),
        ];
        const apis = () =>
            csvApis(record, { file: () => assert.fail('no file is read'), ...replies });

        const citeAs = citableAddress(SHARE, null);
        const shared = await shareCsvAlias(
            apis().deps,
            SHARE,
            csvRequest(share),
            async () => citeAs,
        );

        nextCache.clear();

        const published = await libraryCsvResponse(
            apis().deps.shares,
            LIBRARY,
            new URLSearchParams(library),
            { open: true, citeAs },
        );

        if (byRoute) {
            assert.deepEqual(
                {
                    share: (await answerOf(shared)).slice(0, 2),
                    library: (await answerOf(published)).slice(0, 2),
                },
                byRoute,
            );
        } else {
            assert.deepEqual([await answerOf(shared), await answerOf(published)], [answer, answer]);
        }
    });
}

const noComponent = async () => null;

test('no read of a stored canvas gives a card its owner took off', async () => {
    const gone = { ...stored('gone', 987.125), title: 'Taken off' };
    const record = recordOf({
        slots: [1, 2],
        payload: {
            title: 'Health spending',
            pinnedIds: [],
            removedIds: ['gone', 'gone-slot', 'gone-note'],
            titles: { gone: 'Taken off' },
            notes: { gone: 'Taken off' },
            layout: { gone: { col: 0, row: 0, w: 4, h: 4 } },
            textCards: [{ kind: 'text', id: 'gone-note', title: 'Taken off', body: '' }],
            widgets: [slotted('c1', 1), gone, slotted('gone-slot', 2)],
        },
    });
    const { deps, asked } = apisOf({
        record,
        reply: () => Response.json(slotBody(1, DATASET_FRAME)),
    });
    const read = await readShare(deps.shares, SHARE);

    assert.ok(read);

    const view = await readRecordView(deps, read);
    const reads = {
        record: read,
        view,
        data: disclosureOfView(read, view),
        cards: await cachedShareCards(deps.shares, SHARE),
        embed: await (
            await embedFallbackResponse(
                { ...deps, component: noComponent, cited: citedBy(null) },
                SHARE,
            )
        ).json(),
    };

    for (const [label, answer] of Object.entries(reads)) {
        assert.doesNotMatch(JSON.stringify(answer), /gone|Taken off|987\.125/, label);
    }

    assert.deepEqual(
        view.saved.widgets.map(({ id }) => id),
        ['c1'],
    );
    assert.deepEqual([...new Set(asked)], [`${SHARE_PATH}/slots/1`]);
});

// How share `SHARE` is cited (`citedShareOf`): by its own page with no
// stored citations, or, when a published artifact at `slug` holds it, by
// that Library page with the artifact's `cardCites`.
const citedBy =
    (slug: string | null, cardCites: LibraryCardCite[] = []) =>
    async () => ({
        citeAs: citableAddress(SHARE, slug),
        cardCites: slug === null ? null : cardCites,
    });

// The embed fallback route's answer for `record` on a dfo-apis whose slots
// answer `reply`, cited as `cited` says, with the card reads cut off at
// `deadlineMs`. `headers` are its Cache-Control and X-Robots-Tag.
const fallbackOf = async (
    record: ShareRecord,
    reply: (slot: number) => Response | Promise<Response>,
    {
        deadlineMs,
        cited = citedBy(null),
    }: { deadlineMs?: number; cited?: ReturnType<typeof citedBy> } = {},
) => {
    const { deps } = apisOf({ record, reply });
    const response = await embedFallbackResponse(
        { ...deps, component: noComponent, cited },
        SHARE,
        { deadlineMs },
    );

    return {
        status: response.status,
        headers: [response.headers.get('cache-control'), response.headers.get('x-robots-tag')],
        body: await response.json(),
    };
};

const FALLBACK_HEADERS = ['no-store', 'noindex'];
const SOURCE_LINE = 'Source: World Development Indicators (CC BY 4.0).';
const PAGE_LINK = { label: 'Data and sources', href: `/s/${SHARE}` };
const LATEST_LINK = { label: 'Latest data', href: `/s/${SHARE}` };
const LIBRARY_PAGE = '/library/library-page';

// `body`, a slot read, crediting `label` alone.
const creditedTo = (body: ReturnType<typeof slotBody>, label: string) => ({
    ...body,
    resolved_payload: {
        ...body.resolved_payload,
        description: {
            ...body.resolved_payload.description,
            sources: [{ ref: `provenance/${label}`, label, licence: null }],
        },
    },
});

const drawn = () => Response.json(slotBody(1, DATASET_FRAME));
const endedSlot = () =>
    Response.json(
        { ...slotBody(1, DATASET_FRAME), freshness: 'ended' },
        { headers: { 'x-dfo-checked-at': '2027-03-03T09:00:00+00:00' } },
    );

for (const [label, mode, slug, reply, body] of [
    [
        "a snapshot card share's fallback carries its lead, its source and links to its page and pinned CSV",
        'snapshot',
        null,
        drawn,
        {
            lines: [LEAD, SOURCE_LINE],
            links: [PAGE_LINK, { label: 'CSV', href: pinnedCsv(1, DATASET_FRAME) }],
            complete: true,
        },
    ],
    [
        "a live card share's fallback carries its source, no lead, and links to its latest data and current CSV",
        'live',
        null,
        drawn,
        {
            lines: [SOURCE_LINE],
            links: [LATEST_LINK, { label: 'CSV', href: `/s/${SHARE}/data.csv?slot=1` }],
            complete: true,
        },
    ],
    [
        "a snapshot card share a published artifact holds links to its Library page and that page's pinned CSV",
        'snapshot',
        'library-page',
        drawn,
        {
            lines: [LEAD, SOURCE_LINE],
            links: [
                { ...PAGE_LINK, href: LIBRARY_PAGE },
                {
                    label: 'CSV',
                    href: `${LIBRARY_PAGE}/data.csv?${new URLSearchParams({
                        component_id: CARD.component_id,
                        revision: String(CARD.revision),
                        ...DATASET_FRAME,
                    })}`,
                },
            ],
            complete: true,
        },
    ],
    [
        "a live card share a published artifact holds links to its Library page and that page's current CSV",
        'live',
        'library-page',
        drawn,
        {
            lines: [SOURCE_LINE],
            links: [
                { ...LATEST_LINK, href: LIBRARY_PAGE },
                { label: 'CSV', href: `${LIBRARY_PAGE}/data.csv` },
            ],
            complete: true,
        },
    ],
    [
        'a card share whose read fails gives the links alone and is not complete',
        'live',
        null,
        () => Response.json({ code: 'service_unavailable', retryable: true }, { status: 503 }),
        {
            lines: [],
            links: [LATEST_LINK, { label: 'CSV', href: `/s/${SHARE}/data.csv?slot=1` }],
            complete: false,
        },
    ],
    [
        'a snapshot card share whose frame dfo-apis dropped gives the page link alone and is not complete',
        'snapshot',
        null,
        refusal(410, 'frame_expired'),
        { lines: [], links: [PAGE_LINK], complete: false },
    ],
] as const) {
    test(label, async (t) => {
        t.mock.method(console, 'warn', () => {});
        t.mock.method(console, 'error', () => {});

        assert.deepEqual(
            await fallbackOf(recordOf({ kind: 'card', mode }), reply, { cited: citedBy(slug) }),
            { status: 200, headers: FALLBACK_HEADERS, body },
        );
    });
}

test("a note card share's fallback is complete with the page link alone", async () => {
    const record = recordOf({
        kind: 'card',
        slots: [],
        widgets: [{ kind: 'text', id: 'note', turn: 1, title: 'Why', body: 'Words' }],
    });

    assert.deepEqual(await fallbackOf(record, () => assert.fail('a note reads no slot')), {
        status: 200,
        headers: FALLBACK_HEADERS,
        body: { lines: [], links: [PAGE_LINK], complete: true },
    });
});

for (const [mode, page] of [
    ['snapshot', PAGE_LINK],
    ['live', LATEST_LINK],
] as const) {
    test(`a ${mode} canvas names every publisher once all its cards are read, and none before`, async (t) => {
        t.mock.method(console, 'warn', () => {});
        t.mock.method(console, 'error', () => {});

        const record = recordOf({
            mode,
            slots: [1, 2],
            widgets: [slotted('c1', 1), slotted('c2', 2)],
        });
        let release = () => {};
        const held = new Promise<void>((resolve) => {
            release = resolve;
        });
        const reply = async (slot: number) => {
            if (slot === 2) {
                await held;
            }

            return Response.json(
                creditedTo(slotBody(slot, DATASET_FRAME), slot === 1 ? 'OECD CRS' : 'IMF WEO'),
            );
        };

        assert.deepEqual(await fallbackOf(record, reply, { deadlineMs: 20 }), {
            status: 200,
            headers: FALLBACK_HEADERS,
            body: { lines: [], links: [page], complete: false },
        });

        release();

        assert.deepEqual(await fallbackOf(record, reply, { deadlineMs: 1_000 }), {
            status: 200,
            headers: FALLBACK_HEADERS,
            body: { lines: ['Sources: OECD CRS and IMF WEO.'], links: [page], complete: true },
        });
    });
}

test('a snapshot canvas with a card whose frame dfo-apis dropped names no publisher and is not complete', async (t) => {
    t.mock.method(console, 'warn', () => {});

    const record = recordOf({ slots: [1, 2], widgets: [slotted('c1', 1), slotted('c2', 2)] });
    const reply = (slot: number) =>
        slot === 2
            ? refusal(410, 'frame_expired')()
            : Response.json(creditedTo(slotBody(slot, DATASET_FRAME), 'OECD CRS'));

    assert.deepEqual(await fallbackOf(record, reply), {
        status: 200,
        headers: FALLBACK_HEADERS,
        body: { lines: [], links: [PAGE_LINK], complete: false },
    });
});

test('a snapshot two-slot card share reads the one slot its embed draws, and no history', async () => {
    const record = recordOf({ kind: 'card', slots: [1, 2], payload: null });
    const library = citedBy('library-page');
    const { deps, asked } = apisOf({
        record,
        reply: () => Response.json(slotBody(1, DATASET_FRAME)),
    });
    const fetched: string[] = [];
    const counted = {
        component: noComponent,
        cited: library,
        shares: {
            ...deps.shares,
            ...storeFetches((input: string | URL | Request, init?: RequestInit) => {
                fetched.push(new URL(String(input)).pathname);

                return deps.shares.fetch(input, init);
            }),
        },
    };
    const response = await embedFallbackResponse(counted, SHARE);
    const body = await response.json();

    assert.equal(response.status, 200);
    assert.deepEqual(body.lines, [LEAD, SOURCE_LINE]);
    assert.deepEqual(asked, [`${SHARE_PATH}/slots/1`]);
    assert.deepEqual(
        fetched.filter((path) => path.endsWith('/history')),
        [],
    );

    // Its CSV link, on the Library page, serves the file of that same slot.
    const csv = body.links.find(({ label }: { label: string }) => label === 'CSV');
    const { citeAs } = await library();

    assert.equal(csv?.href.split('?')[0], `${LIBRARY_PAGE}/data.csv`);

    const files = csvApis(record);
    const file = await libraryCsvResponse(
        files.deps.shares,
        { slug: 'library-page', shareId: SHARE },
        new URL(csv.href, SITE_ORIGIN).searchParams,
        { open: true, citeAs },
    );

    assert.equal(file.status, 200);
    assert.ok(files.reads.length > 0);
    assert.deepEqual(
        files.reads.filter((read) => !read.startsWith('/slots/1')),
        [],
    );
});

test("the embed text of a card at the size cap makes no values table, from a read or from the cache, while the card's page draws one", async (t) => {
    const tables = t.mock.method(valuesTable, 'of');
    const record = recordOf({ kind: 'card', mode: 'live' });
    const { deps, asked } = apisOf({
        record,
        reply: () => Response.json(largeSlotRead(CARD.component_id, CARD.revision)),
    });

    for (const read of ['cold', 'cached']) {
        const response = await embedFallbackResponse(
            { ...deps, component: noComponent, cited: citedBy(null) },
            SHARE,
        );
        const { links, complete } = await response.json();

        assert.deepEqual(
            { read, links, complete },
            {
                read,
                links: [LATEST_LINK, { label: 'CSV', href: `/s/${SHARE}/data.csv?slot=1` }],
                complete: true,
            },
        );
    }

    assert.equal(asked.length, 1);
    assert.equal(tables.mock.callCount(), 0);

    // The page draws the card from the same entry, with its table.
    const view = await readRecordView(deps, record, { readLive: true });

    assert.deepEqual(view.drawn, ['c1']);
    assert.equal(asked.length, 1);
    assert.equal(tables.mock.callCount(), 1);
});

test('a live card whose read throws a fault of its own is logged and gives the links alone, not complete', async (t) => {
    const error = t.mock.method(console, 'error', () => {});
    t.mock.method(console, 'warn', () => {});

    // An answer whose reading throws a TypeError, a fault no failed read names.
    const broken = contractExempt(new Response('{}'), 'an answer with an unreadable header');

    broken.headers.get = (name) => {
        if (name.toLowerCase() === 'etag') throw new TypeError('unreadable header');

        return null;
    };

    assert.deepEqual(await fallbackOf(recordOf({ kind: 'card', mode: 'live' }), () => broken), {
        status: 200,
        headers: FALLBACK_HEADERS,
        body: {
            lines: [],
            links: [LATEST_LINK, { label: 'CSV', href: `/s/${SHARE}/data.csv?slot=1` }],
            complete: false,
        },
    });
    assert.deepEqual(
        error.mock.calls.map(({ arguments: [event, fields] }) => [event, fields?.share]),
        [['embed_fallback_failed', SHARE]],
    );
});

test("the embed fallback of a component page credits its charts' sources, and claims none it cannot name", async () => {
    const id = 'comp_00000000000000000000000001';
    const reply = componentOf({
        ...COMPONENT_BASE,
        id,
        kind: 'page',
        live: true,
        items: ['line', 'note'].map((kind, at) => ({
            ...COMPONENT_BASE,
            id: `comp_0000000000000000000000000${at + 2}`,
            kind,
            ...(kind === 'note' ? { text: 'Notes' } : { select: { intent: {} } }),
        })),
    });

    assert.ok(reply);

    const [line, note] = reply.items as Component[];
    const chart = { source: 'World Development Indicators' } as ChartWidget;
    const answerOf = async (component: Component | null) => {
        const response = await embedFallbackResponse(
            {
                shares: {
                    base: 'https://apis.example',
                    nameCaller: () => {},
                    ...storeFetches(async () => assert.fail('no v1 share is read')),
                },
                component: async () => component,
                cited: async (_, address = id) => ({
                    citeAs: citableAddress(address, null),
                    cardCites: null,
                }),
            },
            id,
        );

        return { status: response.status, body: await response.json() };
    };
    const pageOf = (items: Component[]) => answerOf({ ...reply, items });
    const links = [{ label: 'Latest data', href: `/s/${id}` }];

    assert.deepEqual(await pageOf([{ ...line!, chart }, note!]), {
        status: 200,
        body: { lines: ['Source: World Development Indicators.'], links, complete: true },
    });
    // A page with a code is cited by it.
    assert.deepEqual(
        (await answerOf({ ...reply, shareCode: 'Code1234', items: [{ ...line!, chart }] })).body
            .links,
        [{ label: 'Latest data', href: '/s/Code1234' }],
    );
    // A table of rows alone has no drawing to name its source.
    assert.deepEqual(
        (
            await pageOf([
                { ...line!, chart },
                { ...line!, kind: 'table', selection: null },
            ])
        ).body,
        {
            lines: [],
            links,
            complete: true,
        },
    );
    assert.deepEqual((await pageOf([line!])).body, { lines: [], links, complete: false });
    assert.equal((await answerOf(null)).status, 404);
});

test('the embed fallback of an unknown share or a search share is 404', async () => {
    const unknown: SharesBackend = {
        base: 'https://apis.example',
        nameCaller: () => {},
        ...storeFetches(async () => Response.json({ code: 'not_found' }, { status: 404 })),
    };
    const search = apisOf({
        record: recordOf({ kind: 'search', slots: [], payload: null }),
        reply: () => assert.fail('a search share reads no slot'),
    });
    const answers = await Promise.all([
        embedFallbackResponse(
            { shares: unknown, component: noComponent, cited: citedBy(null) },
            SHARE,
        ),
        embedFallbackResponse(
            { ...search.deps, component: noComponent, cited: citedBy(null) },
            SHARE,
        ),
    ]);

    assert.deepEqual(
        answers.map(({ status }) => status),
        [404, 404],
    );
});

// The two ways a canvas card can credit nothing of its own: a slot read
// refused for good, and one whose card draws nothing (`absent`).
const undrawn = [
    refusal(410, 'frame_expired'),
    () =>
        Response.json(
            slotBody(2, DATASET_FRAME, {
                component: { ...describedChart.component, type: 'bar_chart', series: [] },
            }),
        ),
];
const LIBRARY_LATEST = { label: 'Latest data', href: LIBRARY_PAGE };

test("a canvas's embed text credits a card it cannot draw by its stored credits, in page order", async (t) => {
    t.mock.method(console, 'warn', () => {});

    const record = recordOf({
        mode: 'live',
        slots: [1, 2],
        widgets: [slotted('c1', 1), slotted('c2', 2)],
    });
    const WDI = 'dc/base/WorldDevelopmentIndicators';
    const rows = {
        sources: ['World Development Indicators'],
        title: 'Spending by country',
        credits: [{ key: WDI, name: 'World Development Indicators' }],
    };
    const title = 'Health ODA';

    // `credited` says whether the first card's citation credits a source,
    // without which a refused first card leaves the answer incomplete.
    for (const [cardCites, line, credited] of [
        // The refused card comes first, and the source both cards credit
        // keeps the first name and the drawn card's licence.
        [
            [
                {
                    sources: ['OECD CRS', 'WDI'],
                    title,
                    credits: [
                        { key: 'OECD CRS', name: 'OECD CRS' },
                        { key: WDI, name: 'World Development Indicators' },
                    ],
                },
                rows,
            ],
            'Sources: OECD CRS and World Development Indicators (CC BY 4.0).',
            true,
        ],
        // A citation in the source's words credits its stored credits.
        [
            [
                {
                    text: 'OECD (2026), Creditor Reporting System.',
                    title,
                    sources: ['OECD CRS'],
                    credits: [{ key: 'OECD CRS', name: 'OECD CRS', licence: 'CC BY 4.0' }],
                },
                rows,
            ],
            'Sources: OECD CRS (CC BY 4.0) and World Development Indicators (CC BY 4.0).',
            true,
        ],
        // One name under two keys is printed once.
        [
            [
                {
                    sources: ['World Development Indicators'],
                    title,
                    credits: [{ key: 'old/WDI', name: 'World Development Indicators' }],
                },
                rows,
            ],
            SOURCE_LINE,
            true,
        ],
        // A computed card that credits no source credits DFO's calculation,
        // as its drawn copy does, and its inputs nowhere.
        [
            [{ sources: ['Gross ODA', 'GNI'], title, credits: [], computed: true }, rows],
            'Sources: DFO calculation and World Development Indicators (CC BY 4.0).',
            true,
        ],
        // A citation that credits no source, and an artifact that holds none,
        // leave the line to the drawn card.
        [[{ sources: [], title, credits: [] }, rows], SOURCE_LINE, false],
        [[], SOURCE_LINE, false],
        // A citation stored before its credits were credits none, as a
        // missing citation does, so no sentence stands as a source name.
        [[{ text: 'OECD (2026), Creditor Reporting System.', title }, rows], SOURCE_LINE, false],
        [[{ sources: ['OECD CRS'], title }, rows], SOURCE_LINE, false],
    ] satisfies [LibraryCardCite[], string, boolean][]) {
        for (const [first, refused] of undrawn.map(
            (reply, index) => [reply, index === 0] as const,
        )) {
            nextCache.clear();

            const reply = (slot: number) =>
                slot === 1 ? first() : Response.json(slotBody(slot, DATASET_FRAME));

            assert.deepEqual(
                await fallbackOf(record, reply, { cited: citedBy('library-page', cardCites) }),
                {
                    status: 200,
                    headers: FALLBACK_HEADERS,
                    body:
                        refused && !credited
                            ? { lines: [], links: [LIBRARY_LATEST], complete: false }
                            : { lines: [line], links: [LIBRARY_LATEST], complete: true },
                },
            );
        }
    }
});

test("a canvas's embed text credits a stored card by its stored credits, by card id or else in page order", async (t) => {
    t.mock.method(console, 'error', () => {});

    const record = recordOf({
        slots: [1],
        widgets: [
            { id: 'stored', kind: 'chart', turn: 1, title: 'Debt service' },
            slotted('c1', 1),
        ],
    });
    const debt = {
        sources: ['World Bank IDS'],
        title: 'Debt service',
        credits: [{ key: 'World Bank IDS', name: 'World Bank IDS' }],
    };
    const spend = { sources: ['World Development Indicators'], title: 'Spending', credits: [] };
    const both = 'Sources: World Bank IDS and World Development Indicators (CC BY 4.0).';

    for (const [cardCites, line] of [
        // Citations stored in page order, naming no card.
        [[debt, spend], both],
        // Citations naming their cards are read by id, whatever their order.
        [
            [
                { ...spend, card: 'c1' },
                { ...debt, card: 'stored' },
            ],
            both,
        ],
        // A row where only some citations name a card is read by position.
        [[{ ...debt, card: 'c1' }, spend], both],
        // A row naming every card credits none for a card it does not name.
        [
            [
                { ...debt, card: 'c1' },
                { ...spend, card: 'gone' },
            ],
            SOURCE_LINE,
        ],
    ] satisfies [LibraryCardCite[], string][]) {
        nextCache.clear();

        const { body } = await fallbackOf(record, () => Response.json(slotBody(1, DATASET_FRAME)), {
            cited: citedBy('library-page', cardCites),
        });

        assert.deepEqual(body.lines, [line]);
    }
});

test("a card share's embed text credits a refused card by its stored citation, and its own card otherwise", async (t) => {
    t.mock.method(console, 'warn', () => {});

    const oecd = {
        sources: ['OECD CRS'],
        title: 'Health ODA',
        credits: [{ key: 'OECD CRS', name: 'OECD CRS' }],
    };
    const storedOnly = recordOf({
        kind: 'card',
        slots: [],
        widgets: [{ id: 'stored', kind: 'chart', turn: 1 }],
    });
    const live = recordOf({ kind: 'card', mode: 'live' });
    const [refused, absent] = undrawn;
    const pageOnly = (page: object, complete: boolean) => ({ lines: [], links: [page], complete });

    for (const [label, record, reply, cardCites, body] of [
        [
            'a stored card that states nothing',
            storedOnly,
            () => assert.fail('a stored card reads no slot'),
            [oecd],
            pageOnly({ ...PAGE_LINK, href: LIBRARY_PAGE }, true),
        ],
        ['a card that draws nothing', live, absent, [oecd], pageOnly(LIBRARY_LATEST, true)],
        [
            'a refused card whose citation credits a source',
            live,
            refused,
            [oecd],
            { lines: ['Source: OECD CRS.'], links: [LIBRARY_LATEST], complete: true },
        ],
        [
            'a refused card by the citation naming it',
            live,
            refused,
            [{ ...oecd, card: 'c1' }],
            { lines: ['Source: OECD CRS.'], links: [LIBRARY_LATEST], complete: true },
        ],
        [
            'a refused card in an artifact with no citations',
            live,
            refused,
            [],
            pageOnly(LIBRARY_LATEST, false),
        ],
        [
            'a refused card whose citation names another card',
            live,
            refused,
            [{ ...oecd, card: 'gone' }],
            pageOnly(LIBRARY_LATEST, false),
        ],
    ] satisfies [string, ShareRecord, () => Response, LibraryCardCite[], object][]) {
        nextCache.clear();

        assert.deepEqual(
            (await fallbackOf(record, reply, { cited: citedBy('library-page', cardCites) })).body,
            body,
            label,
        );
    }
});

// The Library page reads the text after the embed frame from its own card
// loads (`libraryPageData`), so its Embed panel's first code carries the
// route's text (`embedTextFor`). A card whose read fails leaves both short
// and not complete, and the panel asks the route for the rest.
test('the Library page builds the embed text the route answers, from its own card loads', async (t) => {
    t.mock.method(console, 'warn', () => {});

    const oecd = {
        sources: ['OECD CRS'],
        title: 'Health ODA',
        credits: [{ key: 'OECD CRS', name: 'OECD CRS' }],
    };
    const libraryCsv = `${LIBRARY_PAGE}/data.csv`;
    const [refused, empty] = undrawn;
    const failed = () =>
        Response.json({ code: 'service_unavailable', retryable: true }, { status: 503 });
    const withStored = recordOf({
        slots: [1],
        widgets: [stored('kept', 7), slotted('c1', 1)],
    });

    for (const [label, record, reply, cited, text] of [
        [
            'a snapshot card share on an open Library',
            recordOf({ kind: 'card' }),
            drawn,
            citedBy('library-page'),
            {
                lines: [LEAD, SOURCE_LINE],
                links: [
                    { ...PAGE_LINK, href: LIBRARY_PAGE },
                    {
                        label: 'CSV',
                        href: `${libraryCsv}?${new URLSearchParams({
                            component_id: CARD.component_id,
                            revision: String(CARD.revision),
                            ...DATASET_FRAME,
                        })}`,
                    },
                ],
                complete: true,
            },
        ],
        [
            "a live card share in an admin's preview",
            recordOf({ kind: 'card', mode: 'live' }),
            drawn,
            citedBy(null),
            {
                lines: [SOURCE_LINE],
                links: [LATEST_LINK, { label: 'CSV', href: `/s/${SHARE}/data.csv?slot=1` }],
                complete: true,
            },
        ],
        [
            'a live card share nothing updates any more',
            recordOf({ kind: 'card', mode: 'live' }),
            endedSlot,
            citedBy(null),
            {
                lines: [SOURCE_LINE],
                links: [PAGE_LINK, { label: 'CSV', href: `/s/${SHARE}/data.csv?slot=1` }],
                complete: true,
            },
        ],
        [
            'a live canvas with one card nothing updates any more',
            recordOf({
                mode: 'live',
                slots: [1, 2],
                widgets: [slotted('c1', 1), slotted('c2', 2)],
            }),
            (slot: number) => (slot === 1 ? endedSlot() : drawn()),
            citedBy('library-page'),
            { lines: [SOURCE_LINE], links: [LIBRARY_LATEST], complete: true },
        ],
        [
            'a live canvas with one card nothing updates any more and one with nothing to draw yet',
            recordOf({
                mode: 'live',
                slots: [1, 2],
                widgets: [slotted('c1', 1), slotted('c2', 2)],
            }),
            (slot: number) => (slot === 1 ? endedSlot() : empty()),
            citedBy('library-page'),
            { lines: [SOURCE_LINE], links: [LIBRARY_LATEST], complete: true },
        ],
        [
            'a live canvas with one card nothing updates any more and one refused',
            recordOf({
                mode: 'live',
                slots: [1, 2],
                widgets: [slotted('c1', 1), slotted('c2', 2)],
            }),
            (slot: number) => (slot === 1 ? endedSlot() : refused()),
            citedBy('library-page', [oecd, oecd]),
            {
                lines: ['Sources: World Development Indicators (CC BY 4.0) and OECD CRS.'],
                links: [LIBRARY_LATEST],
                complete: true,
            },
        ],
        [
            'a live canvas with one card nothing updates any more and one with no slot',
            recordOf({
                mode: 'live',
                slots: [1],
                widgets: [slotted('c1', 1), { kind: 'chart', id: 'c2', turn: 1, chartType: 'bar' }],
            }),
            endedSlot,
            citedBy('library-page'),
            { lines: [SOURCE_LINE], links: [LIBRARY_LATEST], complete: true },
        ],
        [
            'a live canvas with one card nothing updates any more and one unread',
            recordOf({
                mode: 'live',
                slots: [1, 2],
                widgets: [slotted('c1', 1), slotted('c2', 2)],
            }),
            (slot: number) => (slot === 1 ? endedSlot() : failed()),
            citedBy('library-page'),
            { lines: [], links: [LIBRARY_LATEST], complete: false },
        ],
        [
            'a live canvas whose refused card a stored citation credits',
            recordOf({
                mode: 'live',
                slots: [1, 2],
                widgets: [slotted('c1', 1), slotted('c2', 2)],
            }),
            (slot: number) => (slot === 1 ? refused() : drawn()),
            citedBy('library-page', [oecd, oecd]),
            {
                lines: ['Sources: OECD CRS and World Development Indicators (CC BY 4.0).'],
                links: [LIBRARY_LATEST],
                complete: true,
            },
        ],
        [
            'a card share whose read fails',
            recordOf({ kind: 'card', mode: 'live' }),
            failed,
            citedBy('library-page'),
            {
                lines: [],
                links: [LIBRARY_LATEST, { label: 'CSV', href: libraryCsv }],
                complete: false,
            },
        ],
        [
            'a canvas with a stored card, which the page knows from the share',
            withStored,
            drawn,
            citedBy('library-page'),
            {
                lines: [SOURCE_LINE],
                links: [{ ...PAGE_LINK, href: LIBRARY_PAGE }],
                complete: true,
            },
        ],
    ] satisfies [
        string,
        ShareRecord,
        (slot: number) => Response,
        ReturnType<typeof citedBy>,
        object,
    ][]) {
        nextCache.clear();

        const { embedText } = await libraryPageData(
            apisOf({ record, reply }).deps.shares,
            {
                slug: 'library-page',
                shareId: SHARE,
                title: 'Health spending',
                description: '',
                sources: [],
                kind: 'canvas',
                cardCites: [],
                cardDates: [],
            },
            SITE_ORIGIN,
            await cited(),
        );

        nextCache.clear();

        assert.deepEqual(
            { page: embedText, route: (await fallbackOf(record, reply, { cited })).body },
            { page: text, route: text },
            label,
        );
    }
});
