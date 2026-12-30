import assert from 'node:assert/strict';
import test, { beforeEach } from 'node:test';

// Before slotCards.ts, which loads next/cache.
import { nextCache } from '../../test/nextCacheStub.ts';

import {
    readShare,
    readShareRecord,
    SharesError,
    type CreateShareBody,
    type ShareRecord,
    type SharesBackend,
} from '../../chat/apisShares.ts';
import type { SavedConversation } from '../../chat/history.ts';
import { studioShareBody } from '../../chat/sharePayload.ts';
import { cachedSlotCheck } from '../../share/cachedReads.ts';
import { shareCacheTag } from '../../share/cardLoad.ts';
import { type ServedCard, servedPin } from '../../share/servedCard.ts';
import { sharedCardAddress } from '../cardDownload.ts';
import { BackendError } from '../liveBackend.ts';
import { cardsToFill } from '../liveCards.ts';
import { publishedCards } from '../../library/publish.ts';
import {
    createdDataCardIds,
    liveCardsRefusal,
    LIVE_SHARE_MAX_DATA_CARDS,
    readEmbedView,
    readFailureResponse,
    readRecordView,
    shownDataCardIds,
    slotDataResponse,
    slotOfQuery,
    slotRefreshResponse,
    type SlotDeps,
} from '../slotCards.ts';
import {
    APIS,
    componentRead,
    DATASET_FRAME,
    legacyRead,
    MOVED_FRAME,
} from './fixtures/component-read.ts';
import { contractExempt } from '../../test/contractReplies.ts';
import { storeFetches } from '../../test/contractBodies.ts';

type Call = { method: string; path: string; headers: Headers; signal?: AbortSignal | null };

beforeEach(nextCache.clear);

// The data route's pin check, as the share's card-data route gives it.
const checkSlot = cachedSlotCheck('Ab3dEf7h');

const NOTE = { kind: 'text', id: 'n1', turn: 1, title: 'Mine', body: 'Words' };

const recordOf = (
    mode: 'live' | 'snapshot',
    { kind = 'canvas', messages = [] }: { kind?: ShareRecord['kind']; messages?: unknown[] } = {},
): ShareRecord => ({
    id: 'Ab3dEf7h',
    kind,
    mode,
    title: 'Aid',
    revision: 1,
    slots: [{ slot: 1, card: { component_id: 'cmp_a0000000', revision: 2, frame: DATASET_FRAME } }],
    payload: {
        id: 'conv-1',
        sessionId: null,
        componentRefs: [],
        title: 'Aid',
        updatedAt: 1,
        messages,
        turnCount: 1,
        pinnedIds: [],
        removedIds: [],
        layout: {},
        widgets: [
            { kind: 'chart', id: 'c1', turn: 1, chartType: 'line', slot: 0 },
            // A data card a live share holds with no slot.
            { kind: 'table', id: 'c2', turn: 1 },
            NOTE,
        ],
    },
    createdAt: '2026-10-28T10:00:00Z',
});

const shareBody = (record: ShareRecord) => ({
    id: record.id,
    kind: record.kind,
    mode: record.mode,
    title: record.title,
    revision: 1,
    slots: record.slots.map((slot) => ({
        ...slot,
    })),
    payload: record.payload,
    created_at: record.createdAt,
});

// What dfo-apis holds for a share the SDK made (`{cards, latest}`, no
// payload): a card share with slot 1 filled, and slot 2 left empty by a
// replace.
const sdkRecordOf = (mode: 'live' | 'snapshot'): ShareRecord => ({
    id: 'Sd9kSh4r',
    kind: 'card',
    mode,
    title: null,
    revision: 1,
    slots: [
        { slot: 1, card: { component_id: 'cmp_a0000000', revision: 2, frame: DATASET_FRAME } },
        { slot: 2, card: null },
    ],
    payload: null,
    createdAt: '2026-10-28T10:00:00Z',
});

const ETAG = '"slot-card-1"';

// dfo-apis' slot card: revision `revision`'s component read, drawn on
// `served`, which the top-level `frame` names as the share's history lists it.
const slotCard = (served: typeof DATASET_FRAME, revision = 2) => {
    const body = componentRead('cmp_a0000000', revision, DATASET_FRAME);

    body['resolved_payload'].provenance.inputs = [served];

    return { ...body, frame: served, freshness: 'current', retention: null };
};

// `record` with slot 1 pinned to `frame`, as a snapshot's record names the
// frame its slot recorded.
const pinnedTo = (record: ShareRecord, frame: typeof DATASET_FRAME): ShareRecord => ({
    ...record,
    slots: record.slots.map((entry) =>
        entry.slot === 1 && entry.card ? { ...entry, card: { ...entry.card, frame } } : entry,
    ),
});

/** A dfo-apis holding `record`, whose slot 1 serves `served`. `slotReply`
 *  replaces its slot card answer, and `historyReply` its history page for
 *  the request's URL, which otherwise lists nothing. */
const depsOf = (
    record: ShareRecord,
    served = DATASET_FRAME,
    slotReply?: (call: Call) => Response | Promise<Response>,
    historyReply: (url: URL) => Response = () => Response.json({ id: record.id, served: [] }),
): { deps: SlotDeps; calls: Call[] } => {
    const calls: Call[] = [];
    const fetcher: typeof fetch = async (input, init) => {
        const url = new URL(String(input));
        const call = {
            method: init?.method ?? 'GET',
            path: `${url.pathname}${url.search}`,
            headers: new Headers(init?.headers),
            signal: init?.signal,
        };

        calls.push(call);

        if (url.pathname === `/internal/presentation/shares/${record.id}`) {
            return Response.json(shareBody(record));
        }

        if (url.pathname === `/internal/presentation/shares/${record.id}/history`) {
            return historyReply(url);
        }

        if (url.pathname === `/internal/presentation/shares/${record.id}/slots/1`) {
            if (slotReply) {
                return slotReply(call);
            }

            const headers = { etag: ETAG, 'cache-control': 'no-cache' };

            return call.headers.get('if-none-match') === ETAG
                ? new Response(null, { status: 304, headers })
                : Response.json(slotCard(served), { headers });
        }

        if (url.pathname.endsWith('/data')) {
            return new Response('year,value\n2024,1\n', {
                headers: { 'content-type': 'text/csv' },
            });
        }

        return Response.json({ code: 'not_found' }, { status: 404 });
    };
    const shares: SharesBackend = { base: APIS, ...storeFetches(fetcher), nameCaller: () => {} };

    return { deps: { shares }, calls };
};

// The slot card reads among `calls`.
const slotReads = (calls: Call[]) => calls.filter(({ path }) => path.includes('/slots/'));

test("a snapshot's slotted cards are drawn on the server on the frame each slot recorded", async () => {
    // A conversation share draws its cards as a canvas does, and its prose
    // comes from the payload.
    const rows = [
        { kind: 'canvas', messages: [] },
        { kind: 'conversation', messages: [{ role: 'user', text: 'aid' }] },
    ] as const;

    for (const { kind, messages } of rows) {
        nextCache.clear();
        // A live share made a snapshot after a data release: its slot
        // recorded a newer frame than the card's revision stands on.
        const record = pinnedTo(
            recordOf('snapshot', { kind, messages: [...messages] }),
            MOVED_FRAME,
        );
        const { deps, calls } = depsOf(record, MOVED_FRAME);
        const view = await readRecordView(deps, record);
        const [chart, table, note] = view.saved.widgets;

        assert.equal(view.live, false, kind);
        assert.deepEqual(view.undrawn, [], kind);
        // Only the slotted card names a slot; its URLs carry it.
        assert.deepEqual(view.slots, { c1: 1 }, kind);
        assert.ok(chart?.kind === 'chart', kind);
        assert.ok(chart.series.length > 0 && chart.title, kind);
        assert.deepEqual(chart.frame, MOVED_FRAME, kind);
        assert.deepEqual(chart.ref, { component_id: 'cmp_a0000000', revision: 2 }, kind);
        // A snapshot's card with no slot stays as stored, and so does a note.
        assert.deepEqual(table, { kind: 'table', id: 'c2', turn: 1 }, kind);
        assert.deepEqual(note, NOTE, kind);
        assert.deepEqual(view.saved.messages, messages, kind);
        // The slot card read, never the revision's own read, with no credential,
        // and one read of the share's history.
        assert.deepEqual(calls.map(({ path }) => path).toSorted(), [
            '/internal/presentation/shares/Ab3dEf7h/history?limit=100',
            '/internal/presentation/shares/Ab3dEf7h/slots/1',
        ]);
        assert.ok(calls.every(({ headers }) => headers.get('x-dfo-principal') === null));
        // The card the read drew from, which its download and data link name.
        assert.deepEqual(
            view.served,
            {
                c1: {
                    shareId: 'Ab3dEf7h',
                    cardId: 'c1',
                    slot: 1,
                    card: { component_id: 'cmp_a0000000', revision: 2 },
                    frame: MOVED_FRAME,
                    mode: 'snapshot',
                    shareRevision: 1,
                    freshness: 'current',
                },
            },
            kind,
        );
    }
});

const servedEntry = (slot: number, frame: typeof DATASET_FRAME, at: string) => ({
    slot,
    component_id: 'cmp_a0000000',
    revision: 2,
    frame,
    rendering: null,
    first_served_at: at,
    retention: null,
    fetchable: true,
});

test("a snapshot card's citation date is when its slot began to show the frame it serves", async () => {
    const record = recordOf('snapshot');
    // Newest first: the live share moved on and back, and slot 2 changed last.
    const history = [
        servedEntry(2, MOVED_FRAME, '2026-10-29T09:00:00Z'),
        servedEntry(1, DATASET_FRAME, '2026-10-28T15:00:00Z'),
        servedEntry(1, MOVED_FRAME, '2026-10-28T12:00:00Z'),
        servedEntry(1, DATASET_FRAME, '2026-10-28T10:00:00Z'),
    ];
    const { deps } = depsOf(record, DATASET_FRAME, undefined, () =>
        Response.json({ id: record.id, served: history }),
    );

    assert.deepEqual((await readRecordView(deps, record)).servedAt, {
        c1: '2026-10-28T15:00:00Z',
    });

    // A slot that changes slowly has its entry on a later page: the cursor
    // is followed until it turns up.
    const paged = depsOf(record, DATASET_FRAME, undefined, (url) =>
        url.searchParams.get('before') === 'p2'
            ? Response.json({ id: record.id, served: history.slice(1), next: 'p3' })
            : Response.json({ id: record.id, served: [history[0]], next: 'p2' }),
    );

    assert.deepEqual((await readRecordView(paged.deps, record)).servedAt, {
        c1: '2026-10-28T15:00:00Z',
    });
    assert.deepEqual(
        paged.calls.flatMap(({ path }) => (path.includes('/history') ? [path] : [])),
        [
            '/internal/presentation/shares/Ab3dEf7h/history?limit=100',
            '/internal/presentation/shares/Ab3dEf7h/history?limit=500&before=p2',
        ],
    );

    // Cursors that come round again end the read at the first repeat.
    const cycling = depsOf(record, DATASET_FRAME, undefined, (url) =>
        Response.json({
            id: record.id,
            served: [history[0]],
            next: url.searchParams.get('before') === 'p2' ? 'p3' : 'p2',
        }),
    );

    assert.deepEqual((await readRecordView(cycling.deps, record)).servedAt, {});
    assert.deepEqual(
        cycling.calls.flatMap(({ path }) => (path.includes('/history') ? [path] : [])),
        [
            '/internal/presentation/shares/Ab3dEf7h/history?limit=100',
            '/internal/presentation/shares/Ab3dEf7h/history?limit=500&before=p2',
            '/internal/presentation/shares/Ab3dEf7h/history?limit=500&before=p3',
        ],
    );

    // No entry for the slot's frame by the end of the history, a later page
    // that fails, a cursor that names the page just read, or no history: no
    // date, and the cards are drawn all the same.
    for (const reply of [
        (url: URL) =>
            url.searchParams.has('before')
                ? Response.json({ id: record.id, served: [history[2]], next: null })
                : Response.json({ id: record.id, served: [history[0]], next: 'p2' }),
        (url: URL) =>
            url.searchParams.has('before')
                ? Response.json({ code: 'service_unavailable', retryable: true }, { status: 503 })
                : Response.json({ id: record.id, served: [history[0]], next: 'p2' }),
        (url: URL) =>
            Response.json({
                id: record.id,
                served: [history[0]],
                next: url.searchParams.get('before') ?? 'p2',
            }),
        () => Response.json({ code: 'service_unavailable', retryable: true }, { status: 503 }),
        () =>
            contractExempt(
                Response.json({ id: record.id, served: [{ slot: 1 }] }),
                'an entry outside the contract',
            ),
    ]) {
        const view = await readRecordView(
            depsOf(record, DATASET_FRAME, undefined, reply).deps,
            record,
        );

        assert.deepEqual(view.servedAt, {});
        assert.deepEqual(view.undrawn, []);
    }

    // A live share's page reads no history.
    const live = depsOf(recordOf('live'));

    assert.deepEqual((await readRecordView(live.deps, recordOf('live'))).servedAt, {});
    assert.equal(live.calls.length, 0);
});

test('protected snapshot metadata supplies dates without reading history, including when a date is absent', async () => {
    for (const at of ['2026-10-28T15:00:00Z', null]) {
        const record = {
            ...recordOf('snapshot'),
            servedSince: at === null ? {} : { 1: at },
        };
        const { deps, calls } = depsOf(record, DATASET_FRAME, undefined, () =>
            Response.json({
                id: record.id,
                served: [servedEntry(1, DATASET_FRAME, '2026-10-28T16:00:00Z')],
            }),
        );
        const view = await readRecordView(deps, record);

        assert.deepEqual(view.servedAt, at === null ? {} : { c1: at });
        assert.equal(
            calls.some(({ path }) => path.includes('/history')),
            false,
        );
    }
});

for (const [label, served, revision] of [
    ['drawn on another frame than its record pins', MOVED_FRAME, 2],
    ['of another revision than its record names', DATASET_FRAME, 3],
] as const) {
    test(`a snapshot card whose slot answers ${label} stays held for the browser`, async (t) => {
        t.mock.method(console, 'error', () => {});

        const record = recordOf('snapshot');
        const { deps } = depsOf(record, DATASET_FRAME, () => {
            const body = slotCard(served);

            return Response.json({ ...body, revision });
        });
        // Control: the reply its record names is drawn.
        const control = await readRecordView(depsOf(record).deps, record);

        assert.deepEqual(control.undrawn, []);
        nextCache.clear();

        const view = await readRecordView(deps, record);
        const [chart] = view.saved.widgets;

        assert.deepEqual(view.undrawn, ['c1']);
        // Its refresh names the card and frame the record pins.
        assert.deepEqual(view.pins, {
            c1: { card: { component_id: 'cmp_a0000000', revision: 2 }, frame: DATASET_FRAME },
        });
        assert.ok(chart?.kind === 'chart');
        assert.deepEqual(chart.series, []);
        assert.deepEqual((await readRecordView(deps, record)).served, {});
    });
}

// A snapshot canvas of 20 data cards, one per slot, each pinned to the
// recorded frame, and a dfo-apis whose slot card reads `reply` answers. It
// counts the slot card reads at the fetch: each URL asked, and the most in
// flight at once.
const twentyCards = (reply: (signal: AbortSignal | null | undefined) => Promise<Response>) => {
    const ids = Array.from({ length: 20 }, (_, n) => n + 1);
    const record: ShareRecord = {
        ...recordOf('snapshot'),
        slots: ids.map((slot) => ({
            slot,
            card: { component_id: 'cmp_a0000000', revision: 2, frame: DATASET_FRAME },
        })),
        payload: {
            ...(recordOf('snapshot').payload as object),
            widgets: ids.map((slot) => ({
                kind: 'chart',
                id: `c${slot}`,
                turn: 1,
                chartType: 'line',
                slot: slot - 1,
            })),
        },
    };
    const asked: string[] = [];
    let inFlight = 0;
    let most = 0;
    const fetcher: typeof fetch = async (input, init) => {
        const url = new URL(String(input));

        if (!/\/slots\/\d+$/.test(url.pathname)) {
            return Response.json({ id: record.id, served: [] });
        }

        asked.push(url.pathname);
        inFlight += 1;
        most = Math.max(most, inFlight);

        try {
            return await reply(init?.signal);
        } finally {
            inFlight -= 1;
        }
    };

    return {
        record,
        deps: { shares: { base: APIS, ...storeFetches(fetcher), nameCaller: () => {} } },
        reads: () => ({ asked: [...asked], most }),
    };
};

test("a snapshot page reads each card's slot once, four at a time, and starts none after its deadline", async (t) => {
    t.mock.method(console, 'error', () => {});

    // Control: every slot answers, so each is read once.
    const prompt = twentyCards(async () => Response.json(slotCard(DATASET_FRAME)));
    const view = await readRecordView(prompt.deps, prompt.record);
    const { asked, most } = prompt.reads();

    assert.deepEqual(view.undrawn, []);
    assert.equal(asked.length, 20);
    assert.equal(new Set(asked).size, 20);
    assert.ok(most <= 4, `${most} in flight`);
    nextCache.clear();

    // Every slot holds its answer until its request is given up.
    const held = twentyCards(
        (signal) =>
            new Promise((_resolve, reject) => {
                if (signal?.aborted) {
                    reject(signal.reason);
                }

                signal?.addEventListener('abort', () => reject(signal.reason));
            }),
    );
    const late = await readRecordView(held.deps, held.record, { deadlineMs: 20 });

    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(late.undrawn.length, 20);
    // The first four reads started; the queued ones never did.
    assert.equal(held.reads().asked.length, 4);
});

test('a snapshot card the server cannot read stays held and is named for the browser to fill', async () => {
    const { deps, calls } = depsOf(recordOf('snapshot'), DATASET_FRAME, () =>
        Response.json({ code: 'service_unavailable', retryable: true }, { status: 503 }),
    );
    const view = await readRecordView(deps, recordOf('snapshot'));
    const [chart] = view.saved.widgets;

    assert.deepEqual(view.undrawn, ['c1']);
    assert.ok(chart?.kind === 'chart');
    assert.deepEqual(chart.series, []);
    assert.deepEqual(chart.ref, { component_id: 'cmp_a0000000', revision: 2 });

    // The failed read fills no cache entry, so the next view reads the slot.
    await readRecordView(deps, recordOf('snapshot'));

    assert.equal(slotReads(calls).length, 2);
});

test('a snapshot page waits a few seconds at most, and leaves an unread card for the browser', async () => {
    // A slot card read that answers only when its request is given up.
    const { deps } = depsOf(
        recordOf('snapshot'),
        DATASET_FRAME,
        ({ signal }) =>
            new Promise((_resolve, reject) =>
                signal?.addEventListener('abort', () => reject(signal.reason)),
            ),
    );
    const view = await readRecordView(deps, recordOf('snapshot'), { deadlineMs: 20 });
    const [chart] = view.saved.widgets;

    assert.deepEqual(view.undrawn, ['c1']);
    assert.deepEqual(view.slots, { c1: 1 });
    assert.ok(chart?.kind === 'chart');
    assert.deepEqual(chart.series, []);
});

test("an SDK share's page draws one card per filled slot, titled by the slot's card", async () => {
    const snapshot = sdkRecordOf('snapshot');
    const { deps, calls } = depsOf(snapshot);
    // The record as readShare parses dfo-apis' answer.
    const record = await readShare(deps.shares, snapshot.id);

    assert.ok(record);

    const view = await readRecordView(deps, record);
    const [card, ...rest] = view.saved.widgets;

    assert.equal(view.kind, 'card');
    assert.deepEqual(rest, []);
    // Held as a table, drawn as the chart its slot serves.
    assert.ok(card?.kind === 'chart');
    assert.equal(card.id, 'slot-1');
    assert.ok(card.title && card.series.length > 0);
    assert.deepEqual(card.ref, { component_id: 'cmp_a0000000', revision: 2 });
    assert.deepEqual(view.slots, { 'slot-1': 1 });
    assert.deepEqual(view.undrawn, []);
    assert.equal(view.saved.title, '');
    assert.deepEqual(view.saved.layout, {});
    assert.equal(calls.at(-1)?.path, '/internal/presentation/shares/Sd9kSh4r/slots/1');

    // A live one leaves the card held for the browser, with its slot.
    const live = await readRecordView(depsOf(sdkRecordOf('live')).deps, sdkRecordOf('live'));

    assert.deepEqual(live.saved.widgets, [
        {
            kind: 'table',
            id: 'slot-1',
            turn: 1,
            title: '',
            columns: [],
            rows: [],
            ref: { component_id: 'cmp_a0000000', revision: 2 },
        },
    ]);
    assert.deepEqual(live.slots, { 'slot-1': 1 });
});

test("a share's page draws the cards the share shows: a card share's first alone", async () => {
    const slots = [1, 2].map((slot) => ({
        slot,
        card: { component_id: 'cmp_a0000000', revision: 2, frame: DATASET_FRAME },
    }));
    const chart = (id: string, slot: number) => ({
        kind: 'chart',
        id,
        turn: 1,
        chartType: 'line',
        slot,
    });
    const saved = {
        ...(recordOf('snapshot').payload as object),
        widgets: [chart('c1', 0), chart('c2', 1), NOTE],
    };
    // Slotted under an older rule: a card the canvas no longer shows holds a
    // slot.
    const hidden = { ...saved, removedIds: ['c2'] };
    const rows = [
        // What the SDK makes: one card per filled slot, and no payload.
        ['card SDK', 'card', null, { 'slot-1': 1 }, ['slot-1']],
        ['canvas SDK', 'canvas', null, { 'slot-1': 1, 'slot-2': 2 }, ['slot-1', 'slot-2']],
        ['canvas', 'canvas', saved, { c1: 1, c2: 2 }, ['c1', 'c2', 'n1']],
        ['conversation', 'conversation', saved, { c1: 1, c2: 2 }, ['c1', 'c2', 'n1']],
        ['canvas, hidden card', 'canvas', hidden, { c1: 1, c2: 2 }, ['c1', 'c2', 'n1']],
        ['conversation, hidden card', 'conversation', hidden, { c1: 1, c2: 2 }, ['c1', 'c2', 'n1']],
    ] as const;

    for (const [label, kind, payload, drawn, ids] of rows) {
        const record: ShareRecord = { ...recordOf('snapshot', { kind }), slots, payload };
        const view = await readRecordView(depsOf(record).deps, record, { read: false });

        assert.deepEqual([view.slots, view.saved.widgets.map(({ id }) => id)], [drawn, ids], label);
    }
});

test("a conversation share's cards name no slot, so they export their own revisions", async () => {
    const record: ShareRecord = {
        ...recordOf('snapshot'),
        kind: 'conversation',
        slots: [],
        payload: {
            ...(recordOf('snapshot').payload as object),
            widgets: [{ kind: 'table', id: 'c2', turn: 1, title: 'T', columns: [], rows: [] }],
        },
    };
    const { deps, calls } = depsOf(record);
    const view = await readRecordView(deps, record);

    assert.deepEqual(view.slots, {});
    assert.equal(calls.length, 0);
});

test("a live share's data cards leave the server held, with their slot's ref", async () => {
    const { deps, calls } = depsOf(recordOf('live'));
    const view = await readRecordView(deps, recordOf('live'));

    assert.equal(view.live, true);
    assert.deepEqual(view.saved.widgets, [
        {
            kind: 'chart',
            id: 'c1',
            turn: 1,
            chartType: 'line',
            title: '',
            categories: [],
            series: [],
            ref: { component_id: 'cmp_a0000000', revision: 2 },
        },
        { kind: 'table', id: 'c2', turn: 1, title: '', columns: [], rows: [], ref: undefined },
        NOTE,
    ]);
    assert.deepEqual(view.undrawn, []);
    assert.equal(calls.length, 0);
});

// The pin the Library's artifact page names for card c1: the frame it
// served before the slot moved on to MOVED_FRAME.
const C1_PIN = { card: { component_id: 'cmp_a0000000', revision: 2 }, frame: DATASET_FRAME };
// Card c1 drawn on the frame its slot serves after it moved on.
const C1_MOVED = { ...C1_PIN, frame: MOVED_FRAME };

// A live slot that serves MOVED_FRAME, whose read on a pin answers `named`.
const movedSlot =
    (named: (call: Call) => Response) =>
    (call: Call): Response =>
        call.path.includes('spec_id=') ? named(call) : Response.json(slotCard(MOVED_FRAME));

// `record` after a replace put revision `revision` of slot 1's component in
// the slot, as dfo-apis' fresh share record names it.
const replacedWith = (record: ShareRecord, revision: number): ShareRecord => ({
    ...record,
    revision: (record.revision ?? 1) + 1,
    slots: record.slots.map((entry) =>
        entry.slot === 1 && entry.card ? { ...entry, card: { ...entry.card, revision } } : entry,
    ),
});

// The card and frame the reference of card c1 names, if any.
const servedPinOf = (view: { served: Record<string, ServedCard> }) =>
    view.served['c1'] && servedPin(view.served['c1']);

test('an embed draws its cards on the server, a pinned live card on its pin after the slot moves on, and confirms them on the next view', async (t) => {
    t.mock.method(console, 'warn', () => {});

    // Each row: the share, the pins, the frame c1 is drawn on, the card and
    // frame its reference names, and whether its slot read names the pin.
    for (const [label, record, pins, frame, served, named] of [
        ['an unpinned live card', recordOf('live'), {}, MOVED_FRAME, C1_MOVED, false],
        ['a pinned live card', recordOf('live'), { c1: C1_PIN }, DATASET_FRAME, C1_PIN, true],
        // A pin of another card than the record holds in the slot, another
        // component or another revision, is lost, so a standalone embed
        // reads the card live with no named read.
        [
            'a pin of another component',
            recordOf('live'),
            { c1: { ...C1_PIN, card: { component_id: 'cmp_b0000000', revision: 2 } } },
            MOVED_FRAME,
            C1_MOVED,
            false,
        ],
        [
            'a pin of another revision',
            recordOf('live'),
            { c1: { ...C1_PIN, card: { component_id: 'cmp_a0000000', revision: 3 } } },
            MOVED_FRAME,
            C1_MOVED,
            false,
        ],
        [
            'a snapshot card',
            pinnedTo(recordOf('snapshot'), MOVED_FRAME),
            {},
            MOVED_FRAME,
            C1_MOVED,
            false,
        ],
    ] as const) {
        nextCache.clear();

        const { deps, calls } = depsOf(
            record,
            MOVED_FRAME,
            // The pinned read answers the card at the revision it names.
            movedSlot(({ path }) =>
                Response.json(
                    slotCard(
                        DATASET_FRAME,
                        Number(new URL(path, APIS).searchParams.get('revision')),
                    ),
                ),
            ),
        );
        const view = await readEmbedView(deps, record, { pins, pinPolicy: 'follow' });
        const [chart] = view.saved.widgets;

        // `drawn` names the live cards the server drew; a snapshot's are all
        // drawn unless `undrawn` names them.
        assert.deepEqual(view.drawn, record.mode === 'live' ? ['c1'] : [], label);
        assert.deepEqual(view.undrawn, [], label);
        assert.ok(chart?.kind === 'chart' && chart.series.length > 0, label);
        assert.deepEqual(chart.frame, frame, label);
        // A drawn card asks the refresh route for nothing, and names the
        // card and frame it was drawn from, with the record's revision.
        assert.equal(view.pins, undefined, label);
        assert.deepEqual(servedPinOf(view), served, label);
        assert.deepEqual(
            [view.served['c1']?.mode, view.served['c1']?.shareRevision, view.served['c1']?.slot],
            [record.mode, 1, 1],
            label,
        );
        assert.deepEqual(
            slotReads(calls).map(({ path }) => path.includes('spec_id=')),
            [named],
            label,
        );

        // A second view draws the same card, asked about by the same read.
        const again = await readEmbedView(deps, record, { pins, pinPolicy: 'follow' });

        assert.deepEqual(again.saved.widgets, view.saved.widgets, label);
        assert.deepEqual(
            slotReads(calls).map(({ path }) => path.includes('spec_id=')),
            [named, named],
            label,
        );
    }
});

test('an embed pinned to a revision the fresh share record no longer holds draws no cached frame of it, and logs the lost pin', async (t) => {
    const warn = t.mock.method(console, 'warn', () => {});

    const record = recordOf('live');
    let revision = 2;
    const { deps, calls } = depsOf(record, DATASET_FRAME, () =>
        Response.json(slotCard(DATASET_FRAME, revision)),
    );

    // The Library page's pin, revision 2 on DATASET_FRAME, drawn and cached.
    const warm = await readEmbedView(deps, record, {
        pins: { c1: C1_PIN },
        pinPolicy: 'follow',
    });

    assert.deepEqual(servedPinOf(warm), C1_PIN);
    assert.equal(slotReads(calls).length, 1);

    // A replace puts revision 3 in the slot, and the fresh record names it.
    revision = 3;

    const replaced = replacedWith(record, 3);
    // A standalone embed reads the slot's live card: one read, revision 3.
    const standalone = await readEmbedView(deps, replaced, {
        pins: { c1: C1_PIN },
        pinPolicy: 'follow',
    });
    const [chart] = standalone.saved.widgets;
    const current = { card: { component_id: 'cmp_a0000000', revision: 3 }, frame: DATASET_FRAME };

    assert.deepEqual(
        slotReads(calls).map(({ path }) => path.includes('spec_id=')),
        [true, false],
    );
    assert.deepEqual(standalone.drawn, ['c1']);
    assert.ok(chart?.kind === 'chart');
    assert.deepEqual(chart.ref, current.card);
    assert.deepEqual(servedPinOf(standalone), current);
    assert.equal(standalone.served['c1']?.shareRevision, 2);
    assert.deepEqual(sharedCardAddress(standalone, 'c1')?.pin, current);

    // A Library artifact's embed shows the card as moved on, with no read.
    const library = await readEmbedView(deps, replaced, {
        pins: { c1: C1_PIN },
        pinPolicy: 'hold',
    });

    assert.equal(slotReads(calls).length, 2);
    assert.deepEqual(library.lost, ['c1']);
    assert.deepEqual([library.drawn, library.served, library.pins], [[], {}, undefined]);
    assert.deepEqual(cardsToFill(library, library.saved.widgets)?.cardIds, ['c2']);

    // Each view logs its lost pin once, under its policy.
    assert.deepEqual(
        warn.mock.calls.map(({ arguments: [, fields] }) => fields),
        ['follow', 'hold'].map((policy) => ({
            share: record.id,
            slot: 1,
            policy,
            pinned: C1_PIN.card,
        })),
    );
});

test('a cached live card downloads the frame it was drawn on: the one its slot moved to, or its own while dfo-apis is down', async (t) => {
    t.mock.method(console, 'warn', () => {});
    t.mock.method(console, 'error', () => {});

    for (const [next, frame, pin] of [
        [() => Response.json(slotCard(MOVED_FRAME)), MOVED_FRAME, C1_MOVED],
        [
            () => Response.json({ code: 'service_unavailable' }, { status: 503 }),
            DATASET_FRAME,
            C1_PIN,
        ],
    ] as const) {
        for (const read of [
            (deps: ReturnType<typeof depsOf>['deps'], record: ReturnType<typeof recordOf>) =>
                readEmbedView(deps, record, { pins: {}, pinPolicy: 'follow' }),
            (deps: ReturnType<typeof depsOf>['deps'], record: ReturnType<typeof recordOf>) =>
                readRecordView(deps, record, { readLive: true }),
        ]) {
            nextCache.clear();

            const record = recordOf('live');
            let reply = (): Response => Response.json(slotCard(DATASET_FRAME));
            const { deps } = depsOf(record, DATASET_FRAME, () => reply());

            await read(deps, record);
            reply = next;

            const view = await read(deps, record);
            const [chart] = view.saved.widgets;

            assert.ok(chart?.kind === 'chart');
            assert.deepEqual(chart.frame, frame);
            assert.deepEqual(sharedCardAddress(view, 'c1')?.pin, pin);
        }
    }
});

test("an embed's pinned card whose read fails for now stays held with its pin, and is stored nowhere", async (t) => {
    t.mock.method(console, 'error', () => {});

    for (const pinPolicy of ['follow', 'hold'] as const) {
        nextCache.clear();

        const record = recordOf('live');
        const { deps, calls } = depsOf(
            record,
            MOVED_FRAME,
            movedSlot(() => Response.json({ code: 'service_unavailable' }, { status: 503 })),
        );
        const view = await readEmbedView(deps, record, { pins: { c1: C1_PIN }, pinPolicy });
        const [chart] = view.saved.widgets;

        // Neither drawn nor settled, so the browser asks for it on its pin,
        // under the same policy.
        assert.deepEqual(view.drawn, [], pinPolicy);
        assert.deepEqual(view.unreadable, [], pinPolicy);
        assert.deepEqual(view.lost, [], pinPolicy);
        assert.deepEqual(view.pins, { c1: C1_PIN }, pinPolicy);
        assert.equal(view.pinPolicy, pinPolicy);
        assert.ok(chart?.kind === 'chart');
        assert.deepEqual(chart.series, []);

        await readEmbedView(deps, record, { pins: { c1: C1_PIN }, pinPolicy });

        assert.equal(slotReads(calls).length, 2, pinPolicy);
    }
});

for (const [label, named] of [
    [
        'is refused',
        () => Response.json({ code: 'frame_not_served', retryable: false }, { status: 404 }),
    ],
    ['answers another frame', () => Response.json(slotCard(MOVED_FRAME))],
] as const) {
    test(`an embed's pinned card whose read ${label} is drawn live alone and moved on in a Library frame, with a warning`, async (t) => {
        const errors = t.mock.method(console, 'error', () => {});
        const warnings = t.mock.method(console, 'warn', () => {});

        const record = recordOf('live');
        const { deps, calls } = depsOf(record, MOVED_FRAME, movedSlot(named));
        const view = await readEmbedView(deps, record, {
            pins: { c1: C1_PIN },
            pinPolicy: 'follow',
        });
        const [chart] = view.saved.widgets;

        assert.deepEqual(view.drawn, ['c1']);
        assert.ok(chart?.kind === 'chart' && chart.series.length > 0);
        assert.deepEqual(chart.frame, MOVED_FRAME);
        assert.equal(view.pins, undefined);
        assert.deepEqual(sharedCardAddress(view, 'c1')?.pin, C1_MOVED);
        assert.equal(errors.mock.callCount(), 0);
        assert.equal(warnings.mock.callCount(), 1);
        assert.deepEqual(
            slotReads(calls).map(({ path }) => path.includes('spec_id=')),
            [true, false],
        );

        // Neither a refusal nor a reply of another frame is stored, so a
        // second view with the same pin reads the pin again, and confirms the
        // cached live card.
        const again = await readEmbedView(deps, record, {
            pins: { c1: C1_PIN },
            pinPolicy: 'follow',
        });

        assert.deepEqual(again.saved.widgets, view.saved.widgets);
        assert.deepEqual(
            slotReads(calls).map(({ path }) => path.includes('spec_id=')),
            [true, false, true, false],
        );

        // A Library artifact's embed reads the pin alone and shows the card
        // as moved on.
        const library = await readEmbedView(deps, record, {
            pins: { c1: C1_PIN },
            pinPolicy: 'hold',
        });

        assert.deepEqual([library.drawn, library.lost, library.served], [[], ['c1'], {}]);
        assert.equal(library.pins, undefined);
        assert.deepEqual(
            slotReads(calls).map(({ path }) => path.includes('spec_id=')),
            [true, false, true, false, true],
        );
    });
}

// The slot's card on MOVED_FRAME with no series, so it draws nothing.
const seriesless = () => {
    const body = slotCard(MOVED_FRAME) as ReturnType<typeof slotCard> & {
        resolved_payload: { component: { series: unknown[] } };
    };

    body.resolved_payload.component.series = [];

    return Response.json(body);
};

for (const [label, live, unreadable] of [
    ['draws nothing', seriesless, ['c1']],
    ['fails for now', () => Response.json({ code: 'service_unavailable' }, { status: 503 }), []],
] as const) {
    test(`an embed's refused pin whose live card ${label} leaves the card no refused pin`, async (t) => {
        t.mock.method(console, 'error', () => {});
        t.mock.method(console, 'warn', () => {});

        const record = recordOf('live');
        const { deps, calls } = depsOf(record, MOVED_FRAME, (call) =>
            call.path.includes('spec_id=')
                ? Response.json({ code: 'frame_not_served', retryable: false }, { status: 404 })
                : live(),
        );
        const view = await readEmbedView(deps, record, {
            pins: { c1: C1_PIN },
            pinPolicy: 'follow',
        });

        assert.deepEqual(view.drawn, []);
        assert.deepEqual(view.unreadable, unreadable);
        assert.equal(view.pins, undefined);
        assert.deepEqual(
            slotReads(calls).map(({ path }) => path.includes('spec_id=')),
            [true, false],
        );
    });
}

test("a live card is its slot's card from dfo-apis, under the slot's ETag and caching", async () => {
    for (const [served, status] of [
        [DATASET_FRAME, 'current'],
        [MOVED_FRAME, 'redrawn'],
    ] as const) {
        const { deps, calls } = depsOf(recordOf('live'), served);
        const response = await slotRefreshResponse(deps, 'Ab3dEf7h', 1, checkSlot);
        const answer = await response.json();

        assert.equal(answer.status, status);
        assert.equal(answer.card.component_id, 'cmp_a0000000');
        assert.deepEqual(answer.card.payload.provenance.inputs, [served]);
        assert.equal(response.headers.get('etag'), ETAG);
        assert.equal(response.headers.get('cache-control'), 'no-cache');
        // The one slot card read, with no credential.
        assert.deepEqual(
            slotReads(calls).map(({ path }) => path),
            ['/internal/presentation/shares/Ab3dEf7h/slots/1'],
        );
        assert.ok(calls.every(({ headers }) => !headers.has('x-dfo-principal')));
    }
});

test("a live card's refresh joins the page's read of its slot that ran past the page's deadline", async (t) => {
    t.mock.method(console, 'warn', () => {});

    const record = recordOf('live');
    const { deps, calls } = depsOf(record, DATASET_FRAME, async () => {
        await new Promise((resolve) => setTimeout(resolve, 40));

        return Response.json(slotCard(MOVED_FRAME));
    });
    const pending: Promise<unknown>[] = [];
    const view = await readRecordView(deps, record, {
        readLive: true,
        deadlineMs: 5,
        waitUntil: (late) => pending.push(late),
    });

    // The page left the card to the browser, whose refresh lands while the
    // page's read runs on.
    assert.deepEqual(view.drawn, []);

    const answer = await (await slotRefreshResponse(deps, 'Ab3dEf7h', 1, checkSlot)).json();

    await Promise.all(pending);

    assert.equal(slotReads(calls).length, 1);
    assert.deepEqual(
        [answer.status, answer.frame, answer.freshness],
        ['redrawn', MOVED_FRAME, 'current'],
    );
    assert.deepEqual(answer.card.payload.provenance.inputs, [MOVED_FRAME]);

    // Once the read has settled, a refresh reads the slot itself.
    await slotRefreshResponse(deps, 'Ab3dEf7h', 1, checkSlot);

    assert.equal(slotReads(calls).length, 2);
});

test("the browser's If-None-Match reaches dfo-apis, and its 304 comes back", async () => {
    const { deps, calls } = depsOf(recordOf('live'));
    const response = await slotRefreshResponse(deps, 'Ab3dEf7h', 1, checkSlot, ETAG);

    assert.equal(response.status, 304);
    assert.equal(response.headers.get('etag'), ETAG);
    assert.equal(await response.text(), '');
    assert.equal(calls.at(-1)?.headers.get('if-none-match'), ETAG);
});

test('a withdrawn card is named by one code in its error and its data file', async () => {
    const revoked = () =>
        Response.json(
            { code: 'frame_unavailable', cause: { code: 'revoked' }, retryable: false },
            { status: 404 },
        );
    const { deps } = depsOf(recordOf('live'), DATASET_FRAME, revoked);
    const refresh = await slotRefreshResponse(deps, 'Ab3dEf7h', 1, checkSlot);

    assert.deepEqual(await refresh.json(), {
        status: 'error',
        code: 'version_withdrawn',
    });

    const file = await slotDataResponse(
        fileDeps(revoked),
        'Ab3dEf7h',
        new URLSearchParams({ slot: '1' }),
        checkSlot,
    );

    assert.equal(file.status, 410);
    assert.equal((await file.json()).code, 'version_withdrawn');
});

test("a slot card refusal is the card's error, not stored", async () => {
    const { deps } = depsOf(recordOf('live'), DATASET_FRAME, () =>
        Response.json({ code: 'service_unavailable', retryable: true }, { status: 503 }),
    );
    const response = await slotRefreshResponse(deps, 'Ab3dEf7h', 1, checkSlot);

    assert.deepEqual(await response.json(), {
        status: 'error',
        code: 'service_unavailable',
        retryable: true,
    });
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.equal(response.headers.get('etag'), null);
});

test('a card route with no slot, or a slot dfo-apis does not have, is 404', async () => {
    const { deps, calls } = depsOf(recordOf('live'));
    const cases: [string, Response][] = [
        ['no slot', await slotRefreshResponse(deps, 'Ab3dEf7h', null, checkSlot)],
        ['no slot', await slotDataResponse(deps, 'Ab3dEf7h', new URLSearchParams(), checkSlot)],
        [
            'slot 0',
            await slotDataResponse(deps, 'Ab3dEf7h', new URLSearchParams({ slot: '0' }), checkSlot),
        ],
        // The share shows no card from slot 2.
        ['slot 2', await slotRefreshResponse(deps, 'Ab3dEf7h', 2, checkSlot)],
        [
            'no such share',
            await slotRefreshResponse(deps, 'Zz9yXx8w', 1, cachedSlotCheck('Zz9yXx8w')),
        ],
        [
            'share id not in form',
            await slotRefreshResponse(deps, '../x', 1, cachedSlotCheck('../x')),
        ],
    ];

    for (const [name, response] of cases) {
        assert.equal(response.status, 404, name);
        assert.equal((await response.json()).code, 'not_found', name);
    }

    // The share shows no card from slot 2, and the other shares hold none,
    // so no slot is read.
    assert.deepEqual(slotReads(calls), []);
});

test("a card share's later slot is served by neither card route, pinned or not", async () => {
    const record: ShareRecord = {
        ...sdkRecordOf('live'),
        slots: [1, 2].map((slot) => ({
            slot,
            card: { component_id: 'cmp_a0000000', revision: 2, frame: DATASET_FRAME },
        })),
    };
    const { deps, calls } = depsOf(record);
    // dfo-apis serves slot 2's card and rows as it serves slot 1's.
    const shares: SharesBackend = {
        ...deps.shares,
        ...storeFetches(async (input, init) => {
            const url = new URL(String(input));

            if (url.pathname === `/internal/presentation/shares/${record.id}/slots/2`) {
                calls.push({ method: 'GET', path: url.pathname, headers: new Headers() });

                return Response.json(slotCard(DATASET_FRAME));
            }

            return deps.shares.fetch(input, init);
        }),
    };
    const twoSlots = { shares };
    const check = cachedSlotCheck(record.id);
    const pin = new URLSearchParams({
        component_id: 'cmp_a0000000',
        revision: '2',
        ...DATASET_FRAME,
    });
    const answers = [
        await slotRefreshResponse(twoSlots, record.id, 2, check),
        await slotDataResponse(twoSlots, record.id, new URLSearchParams({ slot: '2' }), check),
        await slotDataResponse(twoSlots, record.id, new URLSearchParams(`slot=2&${pin}`), check),
    ];

    assert.deepEqual(
        await Promise.all(
            answers.map(async (response) => [response.status, (await response.json()).code]),
        ),
        [
            [404, 'not_found'],
            [404, 'not_found'],
            [404, 'not_found'],
        ],
    );
    assert.deepEqual(slotReads(calls), []);

    // Control: slot 1, which the share shows, is served.
    const shown = await slotRefreshResponse(twoSlots, record.id, 1, check);

    assert.equal(shown.status, 200);
});

test('a slot the cached share lacks is checked against a fresh read of the share', async () => {
    const record: ShareRecord = {
        ...sdkRecordOf('live'),
        kind: 'canvas',
        slots: [1, 2].map((slot) => ({
            slot,
            card: { component_id: 'cmp_a0000000', revision: 2, frame: DATASET_FRAME },
        })),
    };
    const { deps, calls } = depsOf(record);
    const shares: SharesBackend = {
        ...deps.shares,
        ...storeFetches(async (input, init) => {
            const url = new URL(String(input));

            if (url.pathname === `/internal/presentation/shares/${record.id}/slots/3`) {
                calls.push({ method: 'GET', path: url.pathname, headers: new Headers() });

                return Response.json(slotCard(DATASET_FRAME));
            }

            return deps.shares.fetch(input, init);
        }),
    };
    const expired: string[] = [];
    const check = cachedSlotCheck(record.id, (id) => {
        expired.push(id);
        nextCache.revalidateTag(shareCacheTag(id));
    });

    // The cache holds the share with slots 1 and 2.
    assert.equal(await check(shares, 1, null), null);
    await new Promise((resolve) => setTimeout(resolve, 5));
    // dfo-apis' share gains slot 3 after the cache read it.
    record.slots.push({
        slot: 3,
        card: { component_id: 'cmp_a0000000', revision: 2, frame: DATASET_FRAME },
    });

    const response = await slotRefreshResponse({ shares }, record.id, 3, check);

    assert.equal(response.status, 200);
    assert.deepEqual(
        slotReads(calls).map(({ path }) => path),
        [`/internal/presentation/shares/${record.id}/slots/3`],
    );
    // The fresh read found the slot, so the share's entries expire once.
    assert.deepEqual(expired, [record.id]);
});

test("a card share's other slots, and a slot past the most a share holds, make no share read", async () => {
    const record: ShareRecord = {
        ...sdkRecordOf('live'),
        slots: [1, 2].map((slot) => ({
            slot,
            card: { component_id: 'cmp_a0000000', revision: 2, frame: DATASET_FRAME },
        })),
    };
    const { deps, calls } = depsOf(record);
    const check = cachedSlotCheck(record.id, () => assert.fail('nothing expires'));

    // A slot past 24 reads nothing, cached or not.
    assert.deepEqual(await check(deps.shares, 999, null), { code: 'not_found', status: 404 });
    assert.deepEqual(calls, []);

    // The cache holds the card share; its slot 2 answers from the cache.
    assert.equal(await check(deps.shares, 1, null), null);
    await new Promise((resolve) => setTimeout(resolve, 5));
    calls.length = 0;

    assert.deepEqual(await check(deps.shares, 2, null), { code: 'not_found', status: 404 });
    assert.deepEqual(calls, []);

    // A card share whose slot 1 is empty draws its first filled slot, slot 2,
    // on its page and embed. The check passes slot 2 and answers slots 1 and
    // 3 from the cache.
    nextCache.clear();

    const emptyFirst: ShareRecord = {
        ...record,
        slots: [
            { slot: 1, card: null },
            ...[2, 3].map((slot) => ({
                slot,
                card: { component_id: 'cmp_a0000000', revision: 2, frame: DATASET_FRAME },
            })),
        ],
    };
    const later = depsOf(emptyFirst);
    const view = await readRecordView(later.deps, emptyFirst, { read: false });

    assert.deepEqual(view.slots, { 'slot-2': 2 });
    assert.equal(await check(later.deps.shares, 2, null), null);
    await new Promise((resolve) => setTimeout(resolve, 5));
    later.calls.length = 0;

    for (const slot of [1, 3]) {
        assert.deepEqual(
            await check(later.deps.shares, slot, null),
            { code: 'not_found', status: 404 },
            `slot ${slot}`,
        );
    }

    assert.deepEqual(later.calls, []);
});

test('a share read that fails refuses its slots, pinned or not, with no read of one', async () => {
    const record = recordOf('live');
    const { deps, calls } = depsOf(record);
    const shares: SharesBackend = {
        ...deps.shares,
        ...storeFetches(async (input, init) =>
            new URL(String(input)).pathname === `/internal/presentation/shares/${record.id}`
                ? Response.json({ code: 'service_unavailable', retryable: true }, { status: 503 })
                : deps.shares.fetch(input, init),
        ),
    };
    const failing = { shares };
    const pin = new URLSearchParams({
        component_id: 'cmp_a0000000',
        revision: '2',
        ...DATASET_FRAME,
    });
    const query = new URLSearchParams({ slot: '1', format: 'csv', bundle: 'false' });
    const refreshed = await slotRefreshResponse(failing, record.id, 1, checkSlot);

    assert.deepEqual(await refreshed.json(), {
        status: 'error',
        code: 'service_unavailable',
        retryable: true,
    });

    for (const asked of [query, new URLSearchParams(`${query}&${pin}`)]) {
        const file = await slotDataResponse(failing, record.id, asked, checkSlot);
        const { code, retryable } = await file.json();

        assert.deepEqual([file.status, code, retryable], [502, 'service_unavailable', true]);
    }

    assert.equal(slotReads(calls).length, 0);
});

test("a pinned card's refresh reads a snapshot pin's slot once without naming it, and a live pin's slot on the pin, falling back to the live card", async () => {
    const pin = { card: { component_id: 'cmp_a0000000', revision: 2 }, frame: DATASET_FRAME };
    const unpinned = '/internal/presentation/shares/Ab3dEf7h/slots/1';
    const pinned = `${unpinned}?${new URLSearchParams({
        component_id: 'cmp_a0000000',
        revision: '2',
        spec_id: DATASET_FRAME.spec_id,
        content_version: DATASET_FRAME.content_version,
    })}`;
    const refusal = (status: number, code: string) => () =>
        Response.json({ code, retryable: false }, { status });
    // A slot that serves MOVED_FRAME, whose pinned read answers `named`.
    const movedOn =
        (named: () => Response) =>
        ({ path }: Call): Response =>
            path.includes('spec_id=') ? named() : Response.json(slotCard(MOVED_FRAME));
    const failing = refusal(503, 'service_unavailable');

    // Each row: the slot's replies, the pin policy the URL names, the reads
    // made, and the answer's status, with its code for an error.
    for (const [label, reply, pinPolicy, reads, expected] of [
        // A snapshot's record pin, read once and never named to dfo-apis.
        [
            'a snapshot slot that serves the pin',
            () => Response.json(slotCard(DATASET_FRAME)),
            null,
            [unpinned],
            'current',
        ],
        [
            'a snapshot slot that serves another frame',
            movedOn(() => Response.json(slotCard(DATASET_FRAME))),
            null,
            [unpinned],
            'backend_invalid',
        ],
        [
            'a snapshot slot that serves another revision',
            () => Response.json({ ...slotCard(DATASET_FRAME), revision: 3 }),
            null,
            [unpinned],
            'backend_invalid',
        ],
        // A standalone embed's live pin, read on the pin.
        [
            'a live pin the slot serves',
            movedOn(() => Response.json(slotCard(DATASET_FRAME))),
            'follow',
            [pinned],
            'current',
        ],
        [
            'a live pin the slot never served',
            movedOn(refusal(404, 'frame_not_served')),
            'follow',
            [pinned, unpinned],
            'redrawn',
        ],
        [
            'an expired live pin',
            movedOn(refusal(410, 'frame_expired')),
            'follow',
            [pinned, unpinned],
            'redrawn',
        ],
        ['a live pin read that fails', movedOn(failing), 'follow', [pinned, unpinned], 'redrawn'],
        [
            'a live pin answered with another frame',
            () => Response.json(slotCard(MOVED_FRAME)),
            'follow',
            [pinned, unpinned],
            'redrawn',
        ],
        [
            'a live pin whose fallback read fails too',
            failing,
            'follow',
            [pinned, unpinned],
            'service_unavailable',
        ],
        // A Library artifact's live pin: read on the pin alone, a refusal
        // the card's error.
        [
            'a held live pin the slot serves',
            movedOn(() => Response.json(slotCard(DATASET_FRAME))),
            'hold',
            [pinned],
            'current',
        ],
        [
            'a held live pin the slot never served',
            movedOn(refusal(404, 'frame_not_served')),
            'hold',
            [pinned],
            'frame_not_served',
        ],
        [
            'an expired held live pin',
            movedOn(refusal(410, 'frame_expired')),
            'hold',
            [pinned],
            'frame_expired',
        ],
        [
            'a held live pin answered with another frame',
            () => Response.json(slotCard(MOVED_FRAME)),
            'hold',
            [pinned],
            'backend_invalid',
        ],
    ] as const) {
        const { deps, calls } = depsOf(recordOf('live'), DATASET_FRAME, reply);
        const response = await slotRefreshResponse(deps, 'Ab3dEf7h', 1, checkSlot, null, pin, {
            pinPolicy,
        });
        const answer = await response.json();

        assert.deepEqual(
            slotReads(calls).map(({ path }) => path),
            reads,
            label,
        );

        if (expected === 'current' || expected === 'redrawn') {
            const frame = expected === 'current' ? DATASET_FRAME : MOVED_FRAME;

            assert.equal(answer.status, expected, label);
            assert.deepEqual(answer.card.payload.provenance.inputs, [frame], label);
            // The frame the slot drew the card on, which the browser's
            // reference of the card names.
            assert.deepEqual([answer.frame, answer.freshness], [frame, 'current'], label);
        } else {
            assert.deepEqual([answer.status, answer.code], ['error', expected], label);
            assert.equal(response.headers.get('cache-control'), 'no-store', label);
        }
    }

    // A fault of the site's own in the pinned read is thrown, with no
    // fallback read.
    const { deps, calls } = depsOf(recordOf('live'));

    // The share's cards are cached, so the pinned read is the first to name
    // its caller.
    assert.equal(await checkSlot(deps.shares, 1, null), null);
    calls.length = 0;

    const fault = new TypeError('broken');
    let named = 0;
    const faulty: SlotDeps = {
        shares: {
            ...deps.shares,
            nameCaller: () => {
                named += 1;

                if (named === 1) {
                    throw fault;
                }
            },
        },
    };

    await assert.rejects(
        slotRefreshResponse(faulty, 'Ab3dEf7h', 1, checkSlot, null, pin, { pinPolicy: 'follow' }),
        (error) => error === fault,
    );
    assert.deepEqual([named, calls.length], [1, 0]);
});

test('a slot query is a whole number from 1', () => {
    for (const [value, slot] of [
        ['1', 1],
        ['12', 12],
        [null, null],
        ['', null],
        ['0', null],
        ['-1', null],
        ['1.5', null],
        ['01', null],
        ['1e3', null],
        ['9999999999', null],
    ] as const) {
        assert.equal(slotOfQuery(value), slot, String(value));
    }
});

test("a snapshot card's refresh and rows come from its slot, on the frame the slot recorded", async () => {
    const record = pinnedTo(recordOf('snapshot'), MOVED_FRAME);
    const { deps, calls } = depsOf(record, MOVED_FRAME);
    const refreshed = await slotRefreshResponse(deps, 'Ab3dEf7h', 1, checkSlot);

    assert.equal(refreshed.status, 200);
    assert.deepEqual((await refreshed.json()).card.payload.provenance.inputs, [MOVED_FRAME]);

    const file = await slotDataResponse(
        deps,
        'Ab3dEf7h',
        new URLSearchParams({ slot: '1' }),
        checkSlot,
    );

    assert.equal(file.status, 200);
    assert.equal(
        calls.at(-1)?.path,
        '/internal/presentation/shares/Ab3dEf7h/slots/1/data?format=csv&bundle=true',
    );
});

test("a live card's rows come from the slot data route in the format and bundle asked, on any frame", async () => {
    const rows: [Record<string, string>, string][] = [
        [{ format: 'csv', bundle: 'false' }, 'format=csv&bundle=false'],
        [{ format: 'parquet', bundle: 'false' }, 'format=parquet&bundle=false'],
        [{ format: 'csv', bundle: 'true' }, 'format=csv&bundle=true'],
        [{ format: 'xlsx', bundle: 'false' }, 'format=xlsx&bundle=false'],
        [{ format: 'xlsx', bundle: 'true' }, 'format=xlsx&bundle=true'],
        // The components route's default, a CSV bundle, is sent explicitly.
        [{}, 'format=csv&bundle=true'],
        [{ format: 'parquet' }, 'format=parquet&bundle=true'],
    ];

    for (const served of [DATASET_FRAME, MOVED_FRAME]) {
        for (const [query, expected] of rows) {
            const { deps, calls } = depsOf(recordOf('live'), served);
            const response = await slotDataResponse(
                deps,
                'Ab3dEf7h',
                new URLSearchParams({ slot: '1', ...query }),
                checkSlot,
            );
            const name = `${served.content_version} ${JSON.stringify(query)}`;

            assert.equal(response.status, 200, name);
            assert.equal(await response.text(), 'year,value\n2024,1\n', name);
            assert.equal(
                calls.at(-1)?.path,
                `/internal/presentation/shares/Ab3dEf7h/slots/1/data?${expected}`,
                name,
            );
            // Never the stored revision's export, and no credential.
            assert.ok(
                calls.every(
                    ({ path, headers }) =>
                        !path.startsWith('/api/presentation/components/cmp_a0000000/revisions') &&
                        !headers.has('x-dfo-principal'),
                ),
                name,
            );
        }
    }
});

test("dfo-apis' refusal of a live card's format or bundle comes back as a problem, not a file", async () => {
    const record = recordOf('live');
    const { deps } = depsOf(record);
    const refusing: SlotDeps = {
        shares: {
            ...deps.shares,
            ...storeFetches(async (input, init) =>
                new URL(String(input)).pathname.endsWith('/data')
                    ? Response.json({ code: 'request_invalid', retryable: false }, { status: 400 })
                    : deps.shares.fetch(input, init),
            ),
        },
    };
    const response = await slotDataResponse(
        refusing,
        'Ab3dEf7h',
        new URLSearchParams({ slot: '1', format: 'json', bundle: 'true' }),
        checkSlot,
    );

    assert.equal(response.status, 400);
    assert.equal((await response.json()).code, 'request_invalid');
    assert.equal(response.headers.get('cache-control'), 'no-store');
});

// A share whose slot data route answers `file`.
const fileDeps = (file: () => Response): SlotDeps => {
    const { deps } = depsOf(recordOf('live'));

    return {
        shares: {
            ...deps.shares,
            ...storeFetches(async (input, init) =>
                new URL(String(input)).pathname.endsWith('/data')
                    ? file()
                    : deps.shares.fetch(input, init),
            ),
        },
    };
};

for (const [label, file, expected] of [
    [
        'a rate-limited export answers 429 with its wait',
        () =>
            Response.json(
                { code: 'rate_limited', retryable: true },
                { status: 429, headers: { 'retry-after': '12' } },
            ),
        { status: 429, code: 'rate_limited', retryAfter: '12' },
    ],
    [
        'an export dfo-apis cannot draw answers 400',
        () =>
            Response.json(
                { code: 'request_invalid', cause: 'constraint_violation' },
                { status: 400 },
            ),
        { status: 400, code: 'request_invalid', retryAfter: null },
    ],
    [
        'a frame DFO no longer holds answers 410',
        () => Response.json({ code: 'frame_expired' }, { status: 410 }),
        { status: 410, code: 'frame_expired', retryAfter: null },
    ],
] as const) {
    test(`a card's data file: ${label}`, async () => {
        const response = await slotDataResponse(
            fileDeps(file),
            'Ab3dEf7h',
            new URLSearchParams({ slot: '1', format: 'csv', bundle: 'false' }),
            checkSlot,
        );

        assert.deepEqual(
            {
                status: response.status,
                code: (await response.json()).code,
                retryAfter: response.headers.get('retry-after'),
            },
            expected,
        );
        assert.equal(response.headers.get('cache-control'), 'no-store');
    });
}

test("a card's data file with `name` is an attachment of that name and the format's extension", async () => {
    const file = () =>
        new Response('Country,Year\r\n', {
            headers: {
                'content-type': 'application/zip',
                'content-disposition': 'attachment; filename="cmp_a0000000.r2.zip"',
            },
        });

    for (const [query, disposition] of [
        [{}, 'attachment; filename="cmp_a0000000.r2.zip"'],
        [{ name: 'aid-flows-2' }, 'attachment; filename="aid-flows-2.zip"'],
        [{ name: 'aid-flows', bundle: 'false' }, 'attachment; filename="aid-flows.csv"'],
        [
            { name: 'aid-flows', format: 'xlsx', bundle: 'false' },
            'attachment; filename="aid-flows.xlsx"',
        ],
        [
            { name: 'aid-flows', format: 'xlsx', bundle: 'true' },
            'attachment; filename="aid-flows.zip"',
        ],
    ] as const) {
        const response = await slotDataResponse(
            fileDeps(file),
            'Ab3dEf7h',
            new URLSearchParams({ slot: '1', ...query }),
            checkSlot,
        );

        assert.equal(response.status, 200, JSON.stringify(query));
        assert.equal(response.headers.get('content-disposition'), disposition);
    }

    for (const name of ['', '../x', 'a"b', 'Aid', `a${'b'.repeat(128)}`]) {
        const response = await slotDataResponse(
            fileDeps(file),
            'Ab3dEf7h',
            new URLSearchParams({ slot: '1', name }),
            checkSlot,
        );

        assert.equal(response.status, 400, name);
        assert.equal((await response.json()).code, 'request_invalid', name);
    }

    // `bundle` in any form dfo-apis reads as a boolean names the file and
    // goes on as true or false; any other value is refused before a read.
    for (const [bundle, forwarded, disposition] of [
        ['1', 'true', 'attachment; filename="aid-flows.zip"'],
        ['yes', 'true', 'attachment; filename="aid-flows.zip"'],
        ['TRUE', 'true', 'attachment; filename="aid-flows.zip"'],
        ['0', 'false', 'attachment; filename="aid-flows.csv"'],
        ['junk', null, null],
    ] as const) {
        const asked: (string | null)[] = [];
        const deps = fileDeps(file);
        const response = await slotDataResponse(
            {
                shares: {
                    ...deps.shares,
                    ...storeFetches(async (input, init) => {
                        asked.push(new URL(String(input)).searchParams.get('bundle'));

                        return deps.shares.fetch(input, init);
                    }),
                },
            },
            'Ab3dEf7h',
            new URLSearchParams({ slot: '1', name: 'aid-flows', bundle }),
            checkSlot,
        );

        if (forwarded === null) {
            assert.equal(response.status, 400, bundle);
            assert.equal((await response.json()).code, 'request_invalid', bundle);
            assert.deepEqual(asked, [], bundle);
            continue;
        }

        assert.equal(response.status, 200, bundle);
        assert.equal(response.headers.get('content-disposition'), disposition, bundle);
        assert.equal(asked.at(-1), forwarded, bundle);
    }
});

// An export body that records each pull and ends after `chunks`, or with
// a reset when `cut`. A high-water mark of 0 keeps it from pulling before
// anything reads it.
const recordedBody = (cut: boolean) => {
    const pulls = { count: 0 };
    const chunks = ['Country,Year\r\n', 'Ghana,2024\r\n'];
    const body = new ReadableStream<Uint8Array>(
        {
            pull: (controller) => {
                pulls.count += 1;
                const chunk = chunks.shift();

                if (chunk !== undefined) {
                    controller.enqueue(new TextEncoder().encode(chunk));
                } else if (cut) {
                    controller.error(new Error('connection reset'));
                } else {
                    controller.close();
                }
            },
        },
        { highWaterMark: 0 },
    );

    return {
        pulls,
        file: () =>
            contractExempt(
                new Response(body, { headers: { 'content-type': 'text/csv' } }),
                'a body only the code under test reads',
            ),
    };
};

test("a share's data file streams dfo-apis' body, unread until the response is", async () => {
    for (const cut of [false, true]) {
        const { pulls, file } = recordedBody(cut);
        const response = await slotDataResponse(
            fileDeps(file),
            'Ab3dEf7h',
            new URLSearchParams({ slot: '1', format: 'csv', bundle: 'false' }),
            checkSlot,
        );

        assert.equal(response.status, 200, String(cut));
        assert.equal(response.headers.get('content-type'), 'text/csv', String(cut));
        assert.equal(pulls.count, 0, String(cut));

        if (cut) {
            await assert.rejects(response.text());
        } else {
            assert.equal(await response.text(), 'Country,Year\r\nGhana,2024\r\n');
        }

        assert.ok(pulls.count > 0, String(cut));
    }
});

test("a streamed data file's deadline covers dfo-apis' headers, and then each wait for the body's next chunk", async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    // `AbortSignal.timeout` on the mocked clock, so every deadline ticks.
    t.mock.method(AbortSignal, 'timeout', (ms: number) => {
        const controller = new AbortController();

        setTimeout(() => controller.abort(new DOMException('late', 'TimeoutError')), ms);

        return controller.signal;
    });

    // Lets the piped body move its chunks between ticks of the mocked clock.
    const settle = () => new Promise((resolve) => setImmediate(resolve));
    const query = new URLSearchParams({ slot: '1', format: 'csv', bundle: 'true' });
    const signals: AbortSignal[] = [];
    // Every slot passes, so the only reads are the file's.
    const shown = async () => null;
    let body: ReadableStreamDefaultController<Uint8Array> | undefined;
    const streaming: SlotDeps = {
        shares: {
            base: APIS,
            ...storeFetches(async (_input, init) => {
                signals.push(init?.signal as AbortSignal);

                return contractExempt(
                    new Response(
                        new ReadableStream<Uint8Array>({ start: (c) => void (body = c) }),
                        { headers: { 'content-type': 'application/zip' } },
                    ),
                    'a body only the code under test reads',
                );
            }),
            nameCaller: () => {},
        },
    };

    // A body that sends a chunk every 30 seconds for 9.5 minutes completes.
    const steady = await slotDataResponse(streaming, 'Ab3dEf7h', query, shown);
    const steadyText = steady.text();

    for (let chunk = 0; chunk < 19; chunk += 1) {
        body!.enqueue(new TextEncoder().encode('P'));
        await settle();
        t.mock.timers.tick(30_000);
    }

    body!.close();
    assert.equal(await steadyText, 'P'.repeat(19));
    assert.equal(signals[0]!.aborted, false);

    // A body that stalls after its headers errors once the wait runs out,
    // and its read upstream is aborted.
    const stalled = await slotDataResponse(streaming, 'Ab3dEf7h', query, shown);
    let failed: unknown;

    void stalled.text().catch((error: unknown) => {
        failed = error;
    });
    body!.enqueue(new TextEncoder().encode('P'));
    await settle();
    t.mock.timers.tick(34_000);
    await settle();
    assert.deepEqual([failed, signals[1]!.aborted], [undefined, false]);
    t.mock.timers.tick(2_000);
    await settle();
    assert.equal((failed as DOMException | undefined)?.name, 'TimeoutError');
    assert.equal(signals[1]!.aborted, true);

    // A body that keeps coming errors at ten minutes, and its read upstream
    // is aborted.
    const endless = await slotDataResponse(streaming, 'Ab3dEf7h', query, shown);
    let cut: unknown;

    void endless.text().catch((error: unknown) => {
        cut = error;
    });

    for (let chunk = 0; chunk < 19; chunk += 1) {
        body!.enqueue(new TextEncoder().encode('P'));
        await settle();
        t.mock.timers.tick(30_000);
    }

    assert.deepEqual([cut, signals[2]!.aborted], [undefined, false]);
    body!.enqueue(new TextEncoder().encode('P'));
    await settle();
    t.mock.timers.tick(30_000);
    await settle();
    assert.equal((cut as DOMException | undefined)?.name, 'TimeoutError');
    assert.equal(signals[2]!.aborted, true);

    // Headers that do not come by the deadline time out.
    const late = slotDataResponse(
        {
            shares: {
                base: APIS,
                ...storeFetches(
                    (_input, init) =>
                        new Promise((_resolve, reject) =>
                            init?.signal?.addEventListener('abort', () =>
                                reject(init.signal?.reason),
                            ),
                        ),
                ),
                nameCaller: () => {},
            },
        },
        'Ab3dEf7h',
        query,
        shown,
    );

    // The check runs before the file's read starts.
    await settle();
    t.mock.timers.tick(36_000);

    const timedOut = await late;

    const { code, retryable } = await timedOut.json();

    assert.deepEqual([timedOut.status, code, retryable], [502, 'backend_timeout', true]);
});

test('a data file read whole answers 502 for a body cut off before its end', async () => {
    const response = await slotDataResponse(
        fileDeps(recordedBody(true).file),
        'Ab3dEf7h',
        new URLSearchParams({ slot: '1', format: 'csv', bundle: 'false' }),
        checkSlot,
        { whole: true },
    );

    const { code, retryable } = await response.json();

    assert.deepEqual([response.status, code, retryable], [502, 'backend_unreachable', true]);
    assert.equal(response.headers.get('cache-control'), 'no-store');
});

test("a live pin's check uses a cached frame only of the card the share's entry holds", async () => {
    const pin = { card: { component_id: 'cmp_a0000000', revision: 2 }, frame: DATASET_FRAME };
    const record = recordOf('live');
    // The check reads the card on the pin, and the cache keeps it.
    const before = depsOf(record);

    assert.equal(await checkSlot(before.deps.shares, 1, pin), null);
    assert.equal(slotReads(before.calls).length, 1);

    // A replace puts revision 3 in the slot. Once the share's entry is read
    // again, it names revision 3, and dfo-apis no longer serves the pin.
    for (const key of nextCache.stored.keys()) {
        if (key.includes('library-share-cards')) {
            nextCache.stored.delete(key);
        }
    }

    const after = depsOf(replacedWith(record, 3), DATASET_FRAME, ({ path }) =>
        path.includes('spec_id=')
            ? Response.json({ code: 'frame_not_served', retryable: false }, { status: 404 })
            : Response.json(slotCard(DATASET_FRAME, 3)),
    );

    // The cached frame of revision 2 serves nothing: dfo-apis answers.
    assert.deepEqual(await checkSlot(after.deps.shares, 1, pin), {
        code: 'frame_not_served',
        status: 404,
        retryable: false,
    });
    assert.deepEqual(
        slotReads(after.calls).map(({ path }) => path.includes('revision=2')),
        [true],
    );
});

test("a card's data file names a pin of all four values to dfo-apis, reads the card on it before the file, and refuses any other set", async () => {
    const pin = {
        component_id: 'cmp_a0000000',
        revision: '2',
        spec_id: DATASET_FRAME.spec_id,
        content_version: DATASET_FRAME.content_version,
    };
    const { deps, calls } = depsOf(recordOf('snapshot'));
    const download = () =>
        slotDataResponse(
            deps,
            'Ab3dEf7h',
            new URLSearchParams({ slot: '1', format: 'csv', bundle: 'false', ...pin }),
            checkSlot,
        );
    const cardRead = `/internal/presentation/shares/Ab3dEf7h/slots/1?${new URLSearchParams(pin)}`;
    const fileRead = `/internal/presentation/shares/Ab3dEf7h/slots/1/data?format=csv&bundle=false&${new URLSearchParams(pin)}`;

    assert.equal((await download()).status, 200);
    assert.deepEqual(
        calls.map(({ path }) => path),
        ['/internal/presentation/shares/Ab3dEf7h', cardRead, fileRead],
    );

    // A second download confirms the cached card, then reads the file.
    calls.length = 0;
    assert.equal((await download()).status, 200);
    assert.deepEqual(
        calls.map(({ path }) => path),
        [cardRead, fileRead],
    );

    calls.length = 0;

    for (const query of [
        { spec_id: pin.spec_id, content_version: pin.content_version },
        { ...pin, revision: '' },
        { ...pin, revision: '0' },
        { ...pin, revision: '2.5' },
        { component_id: pin.component_id, revision: pin.revision },
    ] as Record<string, string>[]) {
        const refused = await slotDataResponse(
            deps,
            'Ab3dEf7h',
            new URLSearchParams({ slot: '1', ...query }),
            checkSlot,
        );

        assert.deepEqual(
            [refused.status, (await refused.json()).code],
            [400, 'request_invalid'],
            JSON.stringify(query),
        );
    }

    assert.equal(calls.length, 0);
});

// The slot's card on DATASET_FRAME with every value missing, so it draws no
// rows.
const rowless = () => {
    const body = slotCard(DATASET_FRAME) as ReturnType<typeof slotCard> & {
        resolved_payload: { component: { series: { points: { value: number | null }[] }[] } };
    };
    const { component } = body.resolved_payload;

    for (const series of component.series) {
        for (const point of series.points) {
            point.value = null;
        }
    }

    return Response.json(body);
};

for (const [label, mode, served, revision, expected, slotReply] of [
    [
        'a live slot that answers another frame is 502',
        'live',
        MOVED_FRAME,
        '2',
        { status: 502, code: 'card_mismatch', retryable: true, cardReads: 1, stored: false },
        undefined,
    ],
    [
        'a snapshot pin of another card than the slot holds is 404 before any slot read',
        'snapshot',
        DATASET_FRAME,
        '3',
        { status: 404, code: 'frame_not_served', retryable: false, cardReads: 0, stored: false },
        undefined,
    ],
    [
        'a card that draws no rows on the pin is 404',
        'live',
        DATASET_FRAME,
        '2',
        // A load that draws no rows is a lasting answer, kept like a drawn one.
        { status: 404, code: 'not_found', retryable: false, cardReads: 1, stored: true },
        rowless,
    ],
] as const) {
    test(`a pinned data file: ${label}, with no file read`, async () => {
        const pin = {
            component_id: 'cmp_a0000000',
            revision,
            spec_id: DATASET_FRAME.spec_id,
            content_version: DATASET_FRAME.content_version,
        };
        const { deps, calls } = depsOf(recordOf(mode), served, slotReply);
        const response = await slotDataResponse(
            deps,
            'Ab3dEf7h',
            new URLSearchParams({ slot: '1', format: 'csv', bundle: 'false', ...pin }),
            checkSlot,
        );

        const { code, retryable } = await response.json();

        assert.deepEqual(
            {
                status: response.status,
                code,
                retryable,
                cardReads: calls.filter(({ path }) => path.includes('/slots/1?')).length,
                stored: [...nextCache.stored.keys()].some((key) => key.includes('share-card,')),
            },
            expected,
        );
        assert.equal(response.headers.get('cache-control'), 'no-store');
        assert.equal(calls.filter(({ path }) => path.includes('/data?')).length, 0);
    });
}

test('a failed data file read answers under the status it calls for, and says whether to ask again', async () => {
    const answers = [
        new SharesError('not_found', { status: 404 }),
        new SharesError('request_invalid', { status: 400 }),
        new SharesError('unprocessable', { status: 422 }),
        new SharesError('frame_expired', { status: 410 }),
        new SharesError('rate_limited', { status: 429, retryable: true, retryAfterS: 30 }),
        new SharesError('upstream_error', { status: 500 }),
        new SharesError('backend_unreachable', { retryable: true }),
        new SharesError('backend_invalid'),
        new BackendError('backend_invalid'),
    ].map(async (error) => {
        const response = readFailureResponse(error);
        const { retryable } = await response.json();

        return [response.status, response.headers.get('retry-after'), retryable];
    });

    assert.deepEqual(await Promise.all(answers), [
        [404, null, false],
        [400, null, false],
        [422, null, false],
        [410, null, false],
        [429, '30', true],
        [502, null, false],
        [502, null, true],
        // An unreadable reply that states nothing is worth another call.
        [502, null, true],
        [502, null, false],
    ]);
});

// A live share's create body: chart c1 in slot 0 and table c2 in slot 1.
const liveBody = (cards: CreateShareBody['cards']): Pick<CreateShareBody, 'cards' | 'payload'> => ({
    cards,
    payload: {
        widgets: cards.map((_card, slot) => ({ kind: 'chart', id: `c${slot + 1}`, turn: 1, slot })),
    },
});

/** A dfo-apis whose component reads answer by component id; a component
 *  left out answers 404. */
const readsOf = (answers: Record<string, () => Response>): { deps: SlotDeps; paths: string[] } => {
    const paths: string[] = [];
    const fetcher: typeof fetch = async (input) => {
        const url = new URL(String(input));
        const [, id = ''] =
            /^\/internal\/presentation\/components\/([^/]+)\/legacy$/.exec(url.pathname) ?? [];
        const answer = answers[id];

        paths.push(`${url.pathname}${url.search}`);

        return answer ? answer() : Response.json({ code: 'not_found' }, { status: 404 });
    };

    return {
        deps: { shares: { base: APIS, ...storeFetches(fetcher), nameCaller: () => {} } },
        paths,
    };
};

test("a live share's cards pass the check when dfo-apis reads each on a frame a slot can follow", async () => {
    const { deps, paths } = readsOf({
        cmp_0000000000000000000000000A: () =>
            Response.json(legacyRead('cmp_0000000000000000000000000A', 2, DATASET_FRAME)),
        cmp_0000000000000000000000000B: () =>
            Response.json(
                legacyRead('cmp_0000000000000000000000000B', 1, {
                    spec_id: 'ops_x',
                    content_version: 'ocv_1',
                }),
            ),
    });
    const body = liveBody([
        { component_id: 'cmp_0000000000000000000000000A', revision: 2 },
        { component_id: 'cmp_0000000000000000000000000B', revision: 1 },
    ]);

    assert.equal(await liveCardsRefusal(deps, body), null);
    assert.deepEqual(paths.toSorted(), [
        '/internal/presentation/components/cmp_0000000000000000000000000A/legacy?revision=2',
        '/internal/presentation/components/cmp_0000000000000000000000000B/legacy?revision=1',
    ]);
});

test("a live share's check names each card that fails, by its widget", async () => {
    const { deps } = readsOf({
        cmp_0000000000000000000000000A: () =>
            Response.json(legacyRead('cmp_0000000000000000000000000A', 2, DATASET_FRAME)),
        cmp_0000000000000000000000000N: () =>
            Response.json(legacyRead('cmp_0000000000000000000000000N', 1, null)),
    });
    const refusal = await liveCardsRefusal(
        deps,
        liveBody([
            { component_id: 'cmp_0000000000000000000000000A', revision: 2 },
            { component_id: 'cmp_0000000000000000000000000G', revision: 1 },
            { component_id: 'cmp_0000000000000000000000000N', revision: 1 },
        ]),
    );
    const body = await refusal?.json();

    assert.equal(refusal?.status, 400);
    assert.equal(body.code, 'live_cards_blocked');
    assert.deepEqual(body.cards, [
        { id: 'c2', reason: 'unknown_component' },
        { id: 'c3', reason: 'unsupported_frame' },
    ]);
});

test("a live share's check refuses past the card cap without a read, and a failed read as transient", async () => {
    const many = Array.from({ length: LIVE_SHARE_MAX_DATA_CARDS + 1 }, (_card, index) => ({
        component_id: `cmp_${index}`,
        revision: 1,
    }));
    const capped = readsOf({});
    const over = await liveCardsRefusal(capped.deps, liveBody(many));

    assert.equal(over?.status, 400);
    assert.deepEqual(
        await over?.json().then(({ code, limit, count }) => ({ code, limit, count })),
        { code: 'live_too_many_cards', limit: LIVE_SHARE_MAX_DATA_CARDS, count: many.length },
    );
    assert.equal(capped.paths.length, 0);

    const down = readsOf({
        cmp_0000000000000000000000000A: () =>
            Response.json({ code: 'service_unavailable' }, { status: 503 }),
    });
    const failed = await liveCardsRefusal(
        down.deps,
        liveBody([{ component_id: 'cmp_0000000000000000000000000A', revision: 2 }]),
    );

    assert.equal(failed?.status, 502);
    assert.equal((await failed?.json()).code, 'transient_unavailable');
});

test("a live share's check reads only a 404 as a card that names no component", async () => {
    for (const [status, code] of [
        [400, 'request_invalid'],
        [403, 'forbidden'],
        [410, 'version_withdrawn'],
        [429, 'rate_limited'],
    ] as const) {
        const { deps } = readsOf({
            cmp_0000000000000000000000000A: () => Response.json({ code }, { status }),
        });
        const refusal = await liveCardsRefusal(
            deps,
            liveBody([{ component_id: 'cmp_0000000000000000000000000A', revision: 2 }]),
        );

        assert.equal(refusal?.status, 502, String(status));
        assert.equal((await refusal?.json()).code, 'transient_unavailable', String(status));
    }
});

test("a published share's page reads its data cards back in the order publish cites them", async () => {
    const ref = (revision: number) => ({ component_id: 'cmp_a0000000', revision });
    const table = (
        id: string,
        turn: number,
        revision: number,
    ): SavedConversation['widgets'][number] => ({
        kind: 'table',
        id,
        turn,
        title: id,
        columns: [],
        rows: [],
        ref: ref(revision),
    });
    // The manifest lists its cards in another order than `widgets`, `h1` is
    // off the canvas, `l1` is a fork's inherited card, and a note sits
    // among the data cards.
    const saved: SavedConversation = {
        id: 'conv-1',
        sessionId: 'harness-1',
        title: 'Aid',
        updatedAt: 1,
        messages: [],
        turnCount: 2,
        pinnedIds: [],
        removedIds: [],
        layout: {},
        canvas: { compositionId: null, revision: 3, ids: ['k1', 't1', 'c1'] },
        localIds: ['l1'],
        widgets: [
            {
                kind: 'chart',
                id: 'c1',
                turn: 1,
                chartType: 'line',
                title: 'c1',
                categories: [],
                series: [],
                ref: ref(1),
            },
            table('h1', 1, 2),
            table('t1', 2, 3),
            table('l1', 1, 4),
            { kind: 'key_number', id: 'k1', turn: 2, label: 'k1', value: '1', ref: ref(5) },
        ],
        textCards: [{ kind: 'text', id: 'n1', title: 'Mine', body: 'Words' }],
    };

    for (const [kind, mode, cardId, ids] of [
        ['canvas', 'live', undefined, ['c1', 't1', 'l1', 'k1']],
        ['canvas', 'snapshot', undefined, ['c1', 't1', 'l1', 'k1']],
        ['card', 'live', 't1', ['t1']],
    ] as const) {
        const request = { saved, kind, mode, cardId };
        const cited = publishedCards(request).flatMap(({ id, kind: shown }) =>
            shown === 'text' ? [] : [id],
        );
        const body = studioShareBody(request);

        assert.ok(!('unslotted' in body));

        // The share as dfo-apis stores and serves it.
        const stored: SharesBackend = {
            base: APIS,
            nameCaller: () => {},
            ...storeFetches(async () =>
                Response.json({
                    id: 'Ab3dEf7h',
                    kind,
                    mode,
                    title: body.title,
                    revision: 1,
                    slots: body.cards.map((card, index) => ({
                        slot: index + 1,
                        card: { ...card, frame: null },
                    })),
                    payload: JSON.parse(JSON.stringify(body.payload)),
                    created_at: '2026-11-29T10:00:00Z',
                }),
            ),
        };

        assert.deepEqual(cited, ids);
        assert.deepEqual(createdDataCardIds(body), ids);
        assert.deepEqual(shownDataCardIds(await readShareRecord(stored, 'Ab3dEf7h')), ids);
    }
});
