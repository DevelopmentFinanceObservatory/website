/**
 * `cardDownload.ts`: what a card's Download Data offers, the URLs it and the
 * proxy call, and how a file or a refusal comes back. The export route is
 * stubbed with the headers and refusal bodies dfo-apis serves for
 * `GET /api/presentation/components/{id}/revisions/{rev}/data`.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import type { ChartWidget, TextWidget } from '../../chat/widgets.ts';
import {
    CardDownloadError,
    cardDataUrl,
    cardDownloadMessage,
    cardRefOf,
    cardRevisions,
    restoreCardRevisions,
    componentDataTarget,
    fetchCardData,
    PINNED_FIRST_CHOICE,
    pinnedDownloadHref,
    sharedCardAddress,
} from '../cardDownload.ts';
import { THIS_VERSION_WITHDRAWN, WITHDRAWN_TEXT } from '../../search/withdrawn.ts';

const REF = { component_id: 'cmp_9f8e', revision: 3 };

const chart = (spec_id: string): ChartWidget => ({
    kind: 'chart',
    id: 'cmp_9f8e',
    chartType: 'line',
    title: 'ODA to Kenya',
    categories: ['2022', '2023'],
    series: [{ label: 'Kenya', values: [1, 2] }],
    ref: REF,
    frame: { spec_id, content_version: 'cv_1' },
});

test('cardRefOf: a card with a revision exports it, spec_ or ops_ frame alike', () => {
    for (const specId of ['spec_19e7', 'ops_1a2b']) {
        assert.deepEqual(cardRefOf(chart(specId)), REF);
    }
});

test('cardRefOf: a text card, or a card saved without a revision, has none', () => {
    const text: TextWidget = { kind: 'text', id: 't1', title: 'Note', body: '' };
    const unsaved = { ...chart('spec_19e7'), ref: undefined, frame: undefined };

    assert.equal(cardRefOf(text), null);
    assert.equal(cardRefOf(unsaved), null);
});

test('cardRevisions: maps each data card to the revision it draws, skipping text cards', () => {
    const text: TextWidget = { kind: 'text', id: 't1', title: 'Note', body: '' };
    const unsaved = { ...chart('spec_19e7'), id: 'cmp_old', ref: undefined, frame: undefined };

    assert.deepEqual(
        cardRevisions([chart('spec_19e7'), text, unsaved]),
        new Map([['cmp_9f8e', 3]]),
    );
});

test('restoreCardRevisions: legacy saves retain the exact revisions of all data cards', () => {
    const second = {
        ...chart('spec_other'),
        id: 'cmp_second',
        ref: { component_id: 'cmp_second', revision: 7 },
    };

    assert.deepEqual(
        restoreCardRevisions({ sessionId: 'session', widgets: [chart('spec_19e7'), second] }),
        new Map([
            ['cmp_9f8e', 3],
            ['cmp_second', 7],
        ]),
    );
});

test('restoreCardRevisions: a shared copy has no addressable cards, even with saved refs', () => {
    assert.deepEqual(restoreCardRevisions(), new Map());
    assert.deepEqual(
        restoreCardRevisions({
            sessionId: null,
            widgets: [chart('spec_19e7')],
            componentRefs: [REF],
        }),
        new Map(),
    );
});

test('restoreCardRevisions: a saved fork addresses only cards issued in its own session', () => {
    const own = { component_id: 'cmp_own', revision: 2 };
    const widgets = [chart('spec_19e7'), { ...chart('spec_own'), id: own.component_id, ref: own }];
    const saved = JSON.parse(JSON.stringify({ sessionId: 'fork', widgets, componentRefs: [own] }));

    assert.deepEqual(restoreCardRevisions(saved), new Map([[own.component_id, 2]]));
    assert.deepEqual(restoreCardRevisions({ ...saved, componentRefs: [] }), new Map());
});

test('cardDataUrl: names the revision in the path and the file in the query', () => {
    assert.equal(
        cardDataUrl(REF, { format: 'xlsx', bundle: false }),
        '/api/studio/components/cmp_9f8e/revisions/3/data?format=xlsx&bundle=false',
    );
});

test('componentDataTarget: the proxy forwards to the export route with the query as sent', () => {
    assert.equal(
        componentDataTarget('https://apis.example', 'cmp_9f8e', '3', '?format=csv&bundle=true'),
        'https://apis.example/api/presentation/components/cmp_9f8e/revisions/3/data?format=csv&bundle=true',
    );
    assert.equal(
        componentDataTarget('https://apis.example', 'cmp/../x', '3', ''),
        'https://apis.example/api/presentation/components/cmp%2F..%2Fx/revisions/3/data',
    );
});

test('fetchCardData: names the file as Content-Disposition does', async (t) => {
    const fetchMock = t.mock.method(
        globalThis,
        'fetch',
        async () =>
            new Response(new Uint8Array([80, 75, 3, 4]), {
                headers: {
                    'content-type': 'application/zip',
                    'content-disposition': 'attachment; filename="cmp_9f8e.r3.zip"',
                },
            }),
    );

    const { blob, fileName } = await fetchCardData(REF, { format: 'csv', bundle: true });
    const [url] = fetchMock.mock.calls[0]!.arguments as [string];

    assert.equal(url, '/api/studio/components/cmp_9f8e/revisions/3/data?format=csv&bundle=true');
    assert.equal(fileName, 'cmp_9f8e.r3.zip');
    assert.equal(blob.type, 'application/zip');
    assert.equal(blob.size, 4);
});

test('fetchCardData: without Content-Disposition the file is named for the revision', async (t) => {
    t.mock.method(globalThis, 'fetch', async () => new Response('series,value\n'));

    const { fileName } = await fetchCardData(REF, { format: 'parquet', bundle: false });

    assert.equal(fileName, 'cmp_9f8e.r3.parquet');
});

for (const [status, code] of [
    [404, 'not_found'],
    [404, 'frame_unavailable'],
    [400, 'request_invalid'],
    [500, 'internal_error'],
] as const) {
    test(`fetchCardData: a ${status} ${code} refusal throws with its code`, async (t) => {
        t.mock.method(
            globalThis,
            'fetch',
            async () => new Response(JSON.stringify({ code, detail: 'refused' }), { status }),
        );

        await assert.rejects(
            fetchCardData(REF, { format: 'csv', bundle: true }),
            (error: unknown) => error instanceof CardDownloadError && error.code === code,
        );
    });
}

test('cardDownloadMessage: a refused format is named, and only where the format is at fault', () => {
    assert.match(cardDownloadMessage('request_invalid', { format: 'xlsx' }), /Excel/);
    assert.match(cardDownloadMessage('format_unavailable', { format: 'parquet' }), /Parquet/);
    assert.doesNotMatch(cardDownloadMessage('request_invalid', { format: 'parquet' }), /Excel/);
});

test('fetchCardData: a withdrawn card says so, by the code or the cause', async (t) => {
    for (const body of [
        { code: 'snapshot_revoked', retryable: true },
        { code: 'operation_failed', cause: { code: 'version_withdrawn' } },
        { code: 'frame_unavailable', cause: { code: 'revoked' } },
    ]) {
        t.mock.method(globalThis, 'fetch', async () => Response.json(body, { status: 500 }));

        // Only a live share's card draws a corrected version later.
        for (const [shared, message] of [
            [undefined, THIS_VERSION_WITHDRAWN],
            [{ ...SHARED, live: false }, THIS_VERSION_WITHDRAWN],
            [SHARED, WITHDRAWN_TEXT],
        ] as const) {
            await assert.rejects(fetchCardData(REF, { format: 'csv', bundle: true }, { shared }), {
                code: 'version_withdrawn',
                message,
            });
        }
    }
});

test('fetchCardData: a refusal without a JSON body throws with no code', async (t) => {
    t.mock.method(globalThis, 'fetch', async () => new Response('Bad gateway', { status: 502 }));

    await assert.rejects(
        fetchCardData(REF, { format: 'csv', bundle: true }),
        (error: unknown) => error instanceof CardDownloadError && error.code === null,
    );
});

const SHARED = { shareId: 'shr 1', cardId: 'cmp_9f8e', slot: 2, live: true };

test('fetchCardData: a card a slot draws asks that slot for the rows, any other card the export route', async (t) => {
    const asked: string[] = [];

    t.mock.method(globalThis, 'fetch', async (url: string) => {
        asked.push(url);

        return new Response('rows');
    });

    const options = { format: 'parquet', bundle: false } as const;
    // A canvas share whose slot 2 draws the card.
    const canvas = { id: 'shr 1', live: true, slots: { cmp_9f8e: 2 } };
    // A conversation share: no slot draws any card.
    const conversation = { id: 'shr 1', live: true, slots: {} };

    assert.deepEqual(sharedCardAddress(canvas, 'cmp_9f8e'), SHARED);
    assert.equal(sharedCardAddress(conversation, 'cmp_9f8e'), null);
    // A conversation of the viewer's own, which is no share.
    assert.equal(sharedCardAddress(undefined, 'cmp_9f8e'), null);

    // A live card names the card and frame it was drawn from, so its file
    // holds them: the server's reference, or a fill's, which replaces it. A
    // snapshot's slot serves its own pinned frame.
    const pin = {
        card: { component_id: 'cmp_9f8e', revision: 4 },
        frame: { spec_id: 'spec_aid', content_version: 'cv 2' },
    };
    const reference = {
        shareId: 'shr 1',
        cardId: 'cmp_9f8e',
        slot: 2,
        ...pin,
        mode: 'live' as const,
        shareRevision: 3,
        freshness: 'current' as const,
    };
    const drawn = { ...canvas, served: { cmp_9f8e: reference } };
    const filled = { ...pin, frame: { spec_id: 'spec_aid', content_version: 'cv 3' } };

    assert.deepEqual(sharedCardAddress(drawn, 'cmp_9f8e'), { ...SHARED, pin });
    assert.deepEqual(
        sharedCardAddress(drawn, 'cmp_9f8e', { served: { cmp_9f8e: { ...reference, ...filled } } }),
        { ...SHARED, pin: filled },
    );
    assert.deepEqual(sharedCardAddress({ ...drawn, live: false }, 'cmp_9f8e'), {
        ...SHARED,
        live: false,
    });

    for (const share of [canvas, conversation, undefined]) {
        await fetchCardData(REF, options, { shared: sharedCardAddress(share, 'cmp_9f8e') });
    }

    // A Library page's card names the card and frame it drew.
    await fetchCardData(REF, options, {
        shared: {
            ...SHARED,
            pin: {
                card: { component_id: 'cmp_9f8e', revision: 4 },
                frame: { spec_id: 'spec_aid', content_version: 'cv 2' },
            },
        },
    });

    // A Library page's in-page download asks the route to name the file as
    // its link does.
    await fetchCardData(REF, options, { shared: SHARED, fileBase: 'aid-flows-2' });

    assert.deepEqual(asked, [
        '/api/share/shr%201/cards/cmp_9f8e/data?slot=2&format=parquet&bundle=false',
        '/api/studio/components/cmp_9f8e/revisions/3/data?format=parquet&bundle=false',
        '/api/studio/components/cmp_9f8e/revisions/3/data?format=parquet&bundle=false',
        '/api/share/shr%201/cards/cmp_9f8e/data?slot=2&format=parquet&bundle=false&component_id=cmp_9f8e&revision=4&spec_id=spec_aid&content_version=cv+2',
        '/api/share/shr%201/cards/cmp_9f8e/data?slot=2&format=parquet&bundle=false&name=aid-flows-2',
    ]);
});

test("pinnedDownloadHref: a shared card's link fetches the file of the choice on the page's pin", () => {
    const csvHref =
        '/library/aid-flows/data.csv?card=cmp_9f8e&component_id=cmp_9f8e&revision=4&spec_id=spec_aid&content_version=cv+2';
    const link = {
        csvHref,
        shared: {
            ...SHARED,
            pin: {
                card: { component_id: 'cmp_9f8e', revision: 4 },
                frame: { spec_id: 'spec_aid', content_version: 'cv 2' },
            },
        },
        fileBase: 'aid-flows-2',
    };
    const pinQuery = 'component_id=cmp_9f8e&revision=4&spec_id=spec_aid&content_version=cv+2';
    const share = (file: string) =>
        `/api/share/shr%201/cards/cmp_9f8e/data?slot=2&${file}&${pinQuery}&name=aid-flows-2`;

    // Before hydration and before any choice, the link a reader without
    // JavaScript follows.
    assert.equal(pinnedDownloadHref(link, PINNED_FIRST_CHOICE), csvHref);

    for (const [options, expected] of [
        [{ format: 'csv', bundle: false }, csvHref],
        [{ format: 'csv', bundle: true }, share('format=csv&bundle=true')],
        [{ format: 'xlsx', bundle: false }, share('format=xlsx&bundle=false')],
        [{ format: 'xlsx', bundle: true }, share('format=xlsx&bundle=true')],
        [{ format: 'parquet', bundle: false }, share('format=parquet&bundle=false')],
    ] as const) {
        assert.equal(pinnedDownloadHref(link, options), expected, JSON.stringify(options));
    }

    // A share page gives no file name, so the route names the file itself.
    assert.equal(
        pinnedDownloadHref({ ...link, fileBase: undefined }, { format: 'xlsx', bundle: true }),
        `/api/share/shr%201/cards/cmp_9f8e/data?slot=2&format=xlsx&bundle=true&${pinQuery}`,
    );
});

// The share route's answers that are not a file: none may be saved as one.
for (const [name, response, code] of [
    [
        'a refusal of the format',
        () =>
            new Response(JSON.stringify({ code: 'request_invalid', retryable: false }), {
                status: 400,
            }),
        'request_invalid',
    ],
    [
        'a back end out of reach',
        () =>
            new Response(JSON.stringify({ code: 'backend_unreachable', retryable: true }), {
                status: 502,
            }),
        'backend_unreachable',
    ],
    [
        'a share that no longer holds the card',
        () =>
            new Response(JSON.stringify({ code: 'not_found', retryable: false }), { status: 404 }),
        'not_found',
    ],
] as const) {
    test(`fetchCardData: a shared card meeting ${name} throws ${code}`, async (t) => {
        t.mock.method(globalThis, 'fetch', async () => response());

        await assert.rejects(
            fetchCardData(REF, { format: 'csv', bundle: true }, { shared: SHARED }),
            (error: unknown) => error instanceof CardDownloadError && error.code === code,
        );
    });
}

test('fetchCardData: a file whose body stops before its end throws with no code, the retryable failure', async (t) => {
    t.mock.method(
        globalThis,
        'fetch',
        async () =>
            new Response(
                new ReadableStream({
                    start: (controller) => {
                        controller.enqueue(new Uint8Array([80, 75]));
                        controller.error(new TypeError('terminated'));
                    },
                }),
                { headers: { 'content-type': 'application/zip' } },
            ),
    );

    await assert.rejects(
        fetchCardData(REF, { format: 'csv', bundle: true }, { shared: SHARED }),
        (error: unknown) =>
            error instanceof CardDownloadError &&
            error.code === null &&
            error.message === cardDownloadMessage(null),
    );
});

test('fetchCardData: a wait asks less often each time, outlasts a rate limit that resets within it, and ends with one that does not', async (t) => {
    let clock = 0;
    const waits: number[] = [];
    let answers: [status: number, code: string, retryAfter: number][] = [];

    t.mock.method(globalThis, 'fetch', async () => {
        const [status, code, retryAfter] = answers.shift() ?? [];

        return status
            ? Response.json({ code }, { status, headers: { 'retry-after': String(retryAfter) } })
            : new Response('data');
    });

    const download = () =>
        fetchCardData(
            REF,
            { format: 'csv', bundle: true },
            {
                now: () => clock,
                sleep: async (ms) => {
                    waits.push(ms);
                    clock += ms;
                },
            },
        );

    answers = [
        ...Array.from({ length: 4 }, () => [503, 'file_pending', 3] as [number, string, number]),
        [429, 'rate_limited', 40],
    ];
    assert.equal(await (await download()).blob.text(), 'data');
    assert.deepEqual(waits, [3_000, 4_000, 8_000, 16_000, 40_000]);

    answers = [[429, 'allowance_exhausted', 40_000]];
    await assert.rejects(download(), { code: 'allowance_exhausted' });
    assert.equal(waits.length, 5);
});

test('cardDownloadMessage: a stale pin asks a live share to reload, and reads as gone anywhere else', async (t) => {
    for (const code of ['frame_expired', 'frame_not_served']) {
        const live = cardDownloadMessage(code, { live: true });
        const snapshot = cardDownloadMessage(code, { live: false });

        assert.notEqual(live, snapshot);
        assert.notEqual(live, cardDownloadMessage(null));
        assert.equal(snapshot, cardDownloadMessage('frame_unavailable'));
        // Studio's own export names no share.
        assert.equal(cardDownloadMessage(code), snapshot);
    }

    t.mock.method(
        globalThis,
        'fetch',
        async () =>
            new Response(JSON.stringify({ code: 'frame_expired', retryable: false }), {
                status: 410,
            }),
    );

    // A Library page's plain click fetches with the file's name, and shows
    // the same sentence.
    for (const [live, fileBase] of [
        [true, undefined],
        [false, undefined],
        [true, 'aid-flows-2'],
    ] as const) {
        await assert.rejects(
            fetchCardData(
                REF,
                { format: 'csv', bundle: false },
                { shared: { ...SHARED, live }, fileBase },
            ),
            (error: unknown) =>
                error instanceof CardDownloadError &&
                error.code === 'frame_expired' &&
                error.message === cardDownloadMessage('frame_expired', { live }),
        );
    }
});

test('fetchCardData: a refusal with no sentence of its own offers a retry only where one can succeed', async (t) => {
    const final = cardDownloadMessage(null, { retryable: false });

    assert.notEqual(final, cardDownloadMessage(null));

    // A spent allowance says so, and says nothing of the card.
    const spent = cardDownloadMessage('allowance_exhausted', { retryable: false });
    const unmatched = cardDownloadMessage('internal_error', { retryable: false });

    assert.notEqual(spent, final);
    assert.notEqual(unmatched, cardDownloadMessage('internal_error'));

    for (const [status, body, shown] of [
        [429, { code: 'allowance_exhausted', retryable: false }, spent],
        [500, { code: 'internal_error', retryable: false }, unmatched],
        [500, { code: 'internal_error' }, cardDownloadMessage('internal_error')],
        [422, { code: 'constraint_violation' }, final],
        [502, { code: 'constraint_violation' }, cardDownloadMessage(null)],
        [502, { code: 'constraint_violation', retryable: false }, final],
        [404, { code: 'constraint_violation', retryable: true }, cardDownloadMessage(null)],
    ] as const) {
        t.mock.method(globalThis, 'fetch', async () => Response.json(body, { status }));

        await assert.rejects(
            fetchCardData(REF, { format: 'csv', bundle: false }, { shared: SHARED }),
            { message: shown },
            `${status} ${JSON.stringify(body)}`,
        );
    }
});

test('cardDownloadMessage: a stalled export says what happened', () => {
    assert.match(cardDownloadMessage('backend_timeout'), /took too long/);
});
