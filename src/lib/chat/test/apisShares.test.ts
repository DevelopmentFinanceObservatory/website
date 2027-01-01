import { freshnessOf } from '../../share/servedCard.ts';
import assert from 'node:assert/strict';
import test from 'node:test';

import { apisCallerFor, applyApisCaller } from '../../proxy/caller.ts';
import {
    componentRead,
    DATASET_FRAME,
    slotRead,
} from '../../studio/test/fixtures/component-read.ts';
import { problemReply, storeFetches } from '../../test/contractBodies.ts';
import { contractExempt } from '../../test/contractReplies.ts';
import { SERVICE_TOKEN, setEnv, withMetadata } from '../../test/siteProof.ts';

import {
    bodyText,
    createOwnedShare,
    createShare,
    readShare,
    readShareRecord,
    readShareHistory,
    takeDown,
    readSlotCard,
    readSlotFile,
    SharesError,
    type CreateShareBody,
    type SharesBackend,
} from '../apisShares.ts';
import type { ShareTokenDb } from '../shareTokens.ts';

type Call = {
    url: string;
    method: string;
    headers: Headers;
    body: unknown;
    signal: AbortSignal | null | undefined;
};

const APIS = 'https://apis.example';

const backendOf = (
    answer: (call: Call) => Response | Promise<Response>,
): { backend: SharesBackend; calls: Call[] } => {
    const calls: Call[] = [];

    return {
        calls,
        backend: {
            base: APIS,
            nameCaller: (headers) => headers.set('x-dfo-caller', 'ip:test'),
            ...storeFetches(async (input, init) => {
                const call = {
                    url: String(input),
                    method: init?.method ?? 'GET',
                    headers: new Headers(init?.headers),
                    body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined,
                    signal: init?.signal,
                };

                calls.push(call);

                return answer(call);
            }),
        },
    };
};

const RECORD = {
    id: 'Ab3dEf7h',
    kind: 'canvas',
    mode: 'live',
    title: 'Live aid',
    revision: 1,
    slots: [
        {
            slot: 1,
            card: {
                component_id: 'cmp_a0000000',
                revision: 2,
                frame: { spec_id: 'spec_aid', content_version: 'cv_1' },
            },
        },
        {
            slot: 2,
            card: { component_id: 'cmp_b0000000', revision: 1, frame: null },
        },
        { slot: 3, card: null },
    ],
    payload: { widgets: [] },
    created_at: '2026-10-28T10:00:00Z',
};

const CREATED = (call: Call) =>
    Response.json(
        { id: 'Ab3dEf7h', write_token: (call.body as { write_token: string }).write_token },
        { status: 201, headers: { 'cache-control': 'no-store' } },
    );

const CREATE_BODY: CreateShareBody = {
    kind: 'card',
    latest: false,
    title: 'T',
    cards: [{ component_id: 'cmp_a0000000', revision: 2 }],
    payload: null,
};

// The fence read of an account no deletion holds: its user row comes back.
const unfencedSelect = () => ({
    from: () => ({ where: () => ({ limit: async () => [{ id: 'owner' }] }) }),
});

// dfo-apis' form of a client-minted write token.
const WRITE_TOKEN = /^shw_[A-Za-z0-9_-]{22}$/;

test('a create names the caller, sends the body under a minted token, and returns the id and token', async () => {
    const { backend, calls } = backendOf(CREATED);
    const created = await createShare(backend, {
        kind: 'canvas',
        latest: true,
        title: `  ${'t'.repeat(400)}`,
        cards: [{ component_id: 'cmp_a0000000', revision: 2 }],
        payload: { widgets: [] },
    });
    const [call] = calls;
    const { write_token: token, ...body } = call?.body as Record<string, unknown>;

    assert.equal(created.id, 'Ab3dEf7h');
    assert.match(String(token), WRITE_TOKEN);
    assert.equal(created.writeToken, token);
    assert.equal(call?.url, `${APIS}/internal/presentation/shares`);
    assert.equal(call?.method, 'POST');
    assert.equal(call?.headers.get('x-dfo-caller'), 'ip:test');
    assert.equal(call?.headers.get('x-dfo-write-token'), null);
    assert.deepEqual(body, {
        kind: 'canvas',
        latest: true,
        // dfo-apis takes a title of at most 300 characters.
        title: 't'.repeat(300),
        cards: [{ component_id: 'cmp_a0000000', revision: 2 }],
        payload: { widgets: [] },
    });

    // Every create mints its own token.
    await createShare(backend, CREATE_BODY);
    assert.notEqual((calls[1]?.body as Record<string, unknown>)['write_token'], token);

    // The cut counts code points, so an emoji across the bound is kept whole
    // or dropped whole.
    await createShare(backend, { ...CREATE_BODY, title: `${'t'.repeat(299)}😀x` });
    assert.equal((calls[2]?.body as Record<string, unknown>)['title'], `${'t'.repeat(299)}😀`);
});

test('a create that fails in a passing way is sent once more with the same token and body', async () => {
    const failures: [string, () => Response | Promise<Response>][] = [
        ['no answer', () => Promise.reject(new TypeError('fetch failed'))],
        [
            'retryable 503',
            () => Response.json({ code: 'service_unavailable', retryable: true }, { status: 503 }),
        ],
    ];

    for (const [name, fail] of failures) {
        let sent = 0;
        const { backend, calls } = backendOf((call) => (sent++ === 0 ? fail() : CREATED(call)));

        assert.equal((await createShare(backend, CREATE_BODY)).id, 'Ab3dEf7h', name);
        assert.equal(calls.length, 2, name);
        assert.deepEqual(calls[1]?.body, calls[0]?.body, name);
    }
});

test('every call runs under its own deadline, so a timed-out create is tried again afresh', async () => {
    let sent = 0;
    const { backend, calls } = backendOf((call) => {
        if (sent++ > 0) {
            return CREATED(call);
        }

        // The first try's deadline passes.
        return Promise.reject(new DOMException('The operation timed out.', 'TimeoutError'));
    });

    assert.equal((await createShare(backend, CREATE_BODY)).id, 'Ab3dEf7h');
    assert.equal(calls.length, 2);
    assert.ok(calls.every(({ signal }) => signal instanceof AbortSignal && !signal.aborted));
    assert.notEqual(calls[0]?.signal, calls[1]?.signal);

    // A read has its deadline too.
    await readShare(backend, 'Ab3dEf7h').catch(() => null);
    assert.ok(calls[2]?.signal instanceof AbortSignal);
});

test('a share whose token cannot be kept is taken down with that token, and a retryable failure thrown', async () => {
    // The account holds no fence when the create starts, then only the
    // token write is reached: it fails, or another user's row holds the id
    // or the account is being deleted, so no row comes back.
    const writes: [string, () => unknown][] = [
        [
            'write fails',
            () => {
                throw new Error('share_token write failed');
            },
        ],
        [
            'held by another user',
            () => ({
                select: () => ({ onConflictDoUpdate: () => ({ returning: async () => [] }) }),
            }),
        ],
    ];
    // A second try mints a new id, so the site answers it as passing.
    const thrown = { name: 'SharesError', code: 'token_not_kept', retryable: true };

    for (const [name, insert] of writes) {
        const { backend, calls } = backendOf((call) =>
            call.method === 'DELETE' ? new Response(null, { status: 204 }) : CREATED(call),
        );
        const db = { select: unfencedSelect, insert } as unknown as ShareTokenDb;

        await assert.rejects(createOwnedShare({ db, backend }, 'owner', CREATE_BODY), thrown, name);

        const token = (calls[0]?.body as { write_token: string }).write_token;

        assert.deepEqual(
            calls
                .slice(1)
                .map(({ method, url, headers }) => [method, url, headers.get('x-dfo-write-token')]),
            [['DELETE', `${APIS}/internal/presentation/shares/Ab3dEf7h`, token]],
            name,
        );
    }
});

test('a cleanup row that cannot be written keeps the retryable token_not_kept', async () => {
    const { backend } = backendOf((call) =>
        call.method === 'DELETE'
            ? Response.json({ code: 'service_unavailable', retryable: true }, { status: 503 })
            : CREATED(call),
    );
    let inserts = 0;
    // The token write stores nothing, then the cleanup row's write fails.
    const insert = () =>
        ++inserts === 1
            ? { select: () => ({ onConflictDoUpdate: () => ({ returning: async () => [] }) }) }
            : {
                  values: () => ({
                      onConflictDoNothing: async () => {
                          throw new Error('share_cleanup write failed');
                      },
                  }),
              };
    const db = { select: unfencedSelect, insert } as unknown as ShareTokenDb;

    await assert.rejects(createOwnedShare({ db, backend }, 'owner', CREATE_BODY), {
        name: 'SharesError',
        code: 'token_not_kept',
        retryable: true,
    });
    assert.equal(inserts, 2);
});

test('a create is sent at most twice, and a refusal of the request or a spent allowance once', async () => {
    const refusal = (status: number, code: string, retryable: boolean) => () =>
        Response.json({ code, retryable }, { status });
    const rows: [() => Response, number][] = [
        [refusal(503, 'service_unavailable', true), 2],
        [
            () =>
                contractExempt(
                    new Response('Bad gateway', { status: 502 }),
                    "a gateway's own reply",
                ),
            2,
        ],
        [refusal(500, 'internal_error', false), 1],
        [refusal(429, 'allowance_exhausted', true), 1],
        [refusal(413, 'payload_too_large', false), 1],
        // A frame that a new draw can replace refuses this body every time.
        [
            () =>
                Response.json(
                    { code: 'frame_unavailable', cause: { code: 'expired' }, retryable: true },
                    { status: 404 },
                ),
            1,
        ],
    ];

    for (const [answer, expected] of rows) {
        const { backend, calls } = backendOf(answer);
        const refused = await createShare(backend, CREATE_BODY).catch((error: unknown) => error);

        assert.ok(refused instanceof SharesError);
        assert.equal(calls.length, expected, refused.code);
    }
});

test("a refusal throws dfo-apis' code, retryable and Retry-After", async () => {
    const { backend } = backendOf(() =>
        Response.json(
            { code: 'allowance_exhausted', retryable: true, detail: 'secret detail' },
            { status: 429, headers: { 'retry-after': '3600' } },
        ),
    );
    const refused = await createShare(backend, {
        kind: 'card',
        latest: false,
        title: 'T',
        cards: [],
        payload: null,
    }).catch((error: unknown) => error);

    assert.ok(refused instanceof SharesError);
    assert.equal(refused.code, 'allowance_exhausted');
    assert.equal(refused.status, 429);
    assert.equal(refused.retryable, true);
    assert.equal(refused.retryAfterS, 3600);
    assert.ok(!refused.message.includes('secret'));
});

test('a read maps the record, its revision, its empty slots, and slots with no recorded frame', async () => {
    const { backend } = backendOf(() => Response.json(RECORD));

    assert.deepEqual(await readShare(backend, 'Ab3dEf7h'), {
        id: 'Ab3dEf7h',
        kind: 'canvas',
        mode: 'live',
        title: 'Live aid',
        revision: 1,
        slots: [
            {
                slot: 1,
                card: {
                    component_id: 'cmp_a0000000',
                    revision: 2,
                    frame: { spec_id: 'spec_aid', content_version: 'cv_1' },
                },
            },
            { slot: 2, card: { component_id: 'cmp_b0000000', revision: 1, frame: null } },
            { slot: 3, card: null },
        ],
        payload: { widgets: [] },
        createdAt: '2026-10-28T10:00:00Z',
        servedSince: {},
    });
});

test('no share is null: a 404, and an id not in dfo-apis form without a request', async () => {
    const { backend, calls } = backendOf(() =>
        Response.json({ code: 'not_found' }, { status: 404 }),
    );

    assert.equal(await readShare(backend, 'Ab3dEf7h'), null);
    assert.equal(await readShare(backend, '../admin'), null);
    assert.equal(calls.length, 1);
});

const SHARED_SINCE = '2026-10-28T15:00:00+00:00';
const PRIVATE_RECORD = {
    ...RECORD,
    mode: 'snapshot',
    slots: RECORD.slots.map(({ slot, card }) => ({
        slot,
        card,
        served_since: slot === 1 ? SHARED_SINCE : null,
    })),
};
const PRIVATE_PATH = `${APIS}/internal/presentation/shares/${RECORD.id}`;
const privateReply = (body: unknown) =>
    Response.json(body, { headers: { 'cache-control': 'no-store' } });

test("reader requests carry the site's proof with or without a signed-in session", async (t) => {
    setEnv(t, {
        SEARCH_API_BASE: APIS,
        DFO_CALLER_PRINCIPAL: 'fixture-caller-principal',
        CALLER_HMAC_KEY: 'fixture-caller-key',
        TRUSTED_PROXY_HOPS: '0',
        K_SERVICE: 'website',
        APIS_PUBLIC_ADDRESS: undefined,
    });

    const sent = t.mock.fn(async (url: string | URL | Request, init?: RequestInit) => {
        assert.equal(url, PRIVATE_PATH);
        assert.equal(init?.method, 'GET');
        assert.equal(init.redirect, 'manual');
        assert.equal(init.cache, 'no-store');
        assert.equal(init.body, undefined);
        const headers = new Headers(init.headers);
        assert.match(headers.get('x-dfo-caller') ?? '', /^ip:/);
        assert.equal(headers.get('x-dfo-surface'), 'website');
        assert.equal(headers.get('x-dfo-service-token'), SERVICE_TOKEN);
        assert.equal(headers.get('x-dfo-caller-principal'), 'fixture-caller-principal');
        for (const credential of [
            'cookie',
            'authorization',
            'x-dfo-write-token',
            'x-dfo-principal',
            'x-forwarded-for',
        ]) {
            assert.equal(headers.has(credential), false, credential);
        }

        return privateReply(PRIVATE_RECORD);
    });

    t.mock.method(globalThis, 'fetch', withMetadata(sent));

    const nameCaller = apisCallerFor(process.env);
    for (const signedIn of [false, true]) {
        const headers = new Headers({
            'x-forwarded-for': '192.0.2.1',
            'x-dfo-write-token': 'caller-token',
            'x-dfo-principal': 'caller-proof',
            ...(signedIn && {
                cookie: 'session=caller-cookie',
                authorization: 'Bearer caller-token',
            }),
        });
        const record = await readShareRecord(
            {
                base: APIS,
                fetch: async () => assert.fail("a share read goes with the site's proof"),
                nameCaller: (outgoing) =>
                    applyApisCaller(
                        outgoing,
                        nameCaller(headers.get('x-forwarded-for')),
                        'website',
                    ),
            },
            RECORD.id,
        );
        assert.equal(record.id, RECORD.id);
        assert.deepEqual(record.servedSince, { 1: SHARED_SINCE });
        assert.deepEqual(
            record.slots,
            PRIVATE_RECORD.slots.map(({ slot, card }) => ({ slot, card })),
        );
    }
    assert.equal(sent.mock.callCount(), 2);
});

test('a search share keeps the positions of its withdrawn parts', async () => {
    const { backend, calls } = backendOf(() =>
        privateReply({
            ...PRIVATE_RECORD,
            kind: 'search',
            slots: [],
            payload: { query: 'Aid', parts: [{ part_index: 3 }] },
            withdrawn_parts: [0, 2],
        }),
    );
    const record = await readShareRecord(backend, RECORD.id);
    assert.deepEqual(record.withdrawnParts, [0, 2]);
    assert.deepEqual(record.payload, { query: 'Aid', parts: [{ part_index: 3 }] });
    assert.deepEqual(record.servedSince, {});
    assert.deepEqual(
        calls.map(({ url }) => url),
        [PRIVATE_PATH],
    );
});

test('protected metadata distinguishes missing shares, upstream 404s, and withdrawals', async () => {
    for (const [answer, code] of [
        [problemReply(404, 'not_found'), null],
        [
            contractExempt(
                new Response('Missing upstream route', { status: 404 }),
                'An intermediary answered HTML instead of the API problem.',
            ),
            'backend_refused',
        ],
        [problemReply(410, 'version_withdrawn'), 'version_withdrawn'],
    ] as const) {
        const { backend, calls } = backendOf(() => answer);
        const result = readShare(backend, RECORD.id);
        if (code === null) assert.equal(await result, null);
        else await assert.rejects(result, { name: 'SharesError', code, status: answer.status });
        assert.deepEqual(
            calls.map(({ url }) => url),
            [PRIVATE_PATH],
        );
    }
});

test('protected metadata refuses malformed withdrawal positions, revisions and snapshot dates', async () => {
    const invalid = [
        ...[null, '0', [-1], [1.5], [0, 0], ['2'], [Number.MAX_SAFE_INTEGER + 1]].map(
            (withdrawn_parts) => ({ ...PRIVATE_RECORD, withdrawn_parts }),
        ),
        ...[undefined, 0, 1.5, '2'].map((revision) => ({ ...PRIVATE_RECORD, revision })),
        ...[undefined, 123, '2026-10-28', 'yesterday'].map((served_since) => ({
            ...PRIVATE_RECORD,
            slots: [{ ...PRIVATE_RECORD.slots[0], served_since }],
        })),
    ];
    for (const body of invalid) {
        const { backend, calls } = backendOf(() =>
            contractExempt(
                privateReply(body),
                'Exercise runtime parsing of malformed upstream metadata.',
            ),
        );
        await assert.rejects(readShareRecord(backend, RECORD.id), {
            name: 'SharesError',
            code: 'backend_invalid',
        });
        assert.deepEqual(
            calls.map(({ url }) => url),
            [PRIVATE_PATH],
        );
    }
});

test('a slot card read passes If-None-Match on and gives the body, frame, ETag and caching', async () => {
    const frame = { spec_id: 'spec_aid', content_version: 'cv_1' };
    const card = { ...slotRead('cmp_a0000000', 3, frame), retention: null };
    const { backend, calls } = backendOf((call) =>
        call.headers.get('if-none-match') === '"e1"'
            ? new Response(null, {
                  status: 304,
                  headers: { etag: '"e1"', 'cache-control': 'no-cache' },
              })
            : Response.json(card, { headers: { etag: '"e1"', 'cache-control': 'no-cache' } }),
    );

    assert.deepEqual(await readSlotCard(backend, 'Ab3dEf7h', 1), {
        body: card,
        frame,
        freshness: 'current',
        etag: '"e1"',
        cacheControl: 'no-cache',
    });
    assert.deepEqual(await readSlotCard(backend, 'Ab3dEf7h', 1, { ifNoneMatch: '"e1"' }), {
        body: null,
        frame: null,
        freshness: null,
        etag: '"e1"',
        cacheControl: 'no-cache',
    });
    await readSlotCard(backend, 'Ab3dEf7h', 1, {
        pin: { card: { component_id: 'cmp_a0000000', revision: 3 }, frame },
    });
    assert.deepEqual(
        calls.map(({ url }) => url),
        [
            `${APIS}/internal/presentation/shares/Ab3dEf7h/slots/1`,
            `${APIS}/internal/presentation/shares/Ab3dEf7h/slots/1`,
            `${APIS}/internal/presentation/shares/Ab3dEf7h/slots/1?component_id=cmp_a0000000&revision=3&spec_id=spec_aid&content_version=cv_1`,
        ],
    );
    assert.equal(calls[0]?.headers.get('if-none-match'), null);
});

test('a slot nothing updates is read with the time dfo-apis last checked it', async () => {
    for (const checkedAt of ['2027-03-03T09:00:00+00:00', null]) {
        const { backend } = backendOf(() =>
            Response.json(
                { ...slotRead('cmp_a0000000', 3, null), retention: null, freshness: 'ended' },
                { headers: checkedAt ? { 'x-dfo-checked-at': checkedAt } : {} },
            ),
        );
        const { freshness } = await readSlotCard(backend, 'Ab3dEf7h', 1);

        assert.deepEqual(freshness, { ended: checkedAt });
        // The browser reads the same freshness from the refresh route's JSON.
        assert.deepEqual(freshnessOf(JSON.parse(JSON.stringify(freshness))), freshness);
    }
});

test("a slot file read asks dfo-apis' slot data route for the format and bundle given", async () => {
    const { backend, calls } = backendOf(
        () => new Response('year,value\n', { headers: { 'content-type': 'text/csv' } }),
    );

    assert.equal(
        await (
            await readSlotFile(backend, 'Ab3dEf7h', 2, { format: 'csv', bundle: 'true' })
        ).text(),
        'year,value\n',
    );
    await readSlotFile(backend, 'Ab3dEf7h', 2, { format: 'xlsx', bundle: 'false' });
    await readSlotFile(backend, 'Ab3dEf7h', 2, {
        format: 'csv',
        bundle: 'false',
        pin: {
            card: { component_id: 'cmp_a0000000', revision: 3 },
            frame: { spec_id: 'spec_aid', content_version: 'cv_1' },
        },
    });
    assert.deepEqual(
        calls.map(({ url }) => url),
        [
            `${APIS}/internal/presentation/shares/Ab3dEf7h/slots/2/data?format=csv&bundle=true`,
            `${APIS}/internal/presentation/shares/Ab3dEf7h/slots/2/data?format=xlsx&bundle=false`,
            `${APIS}/internal/presentation/shares/Ab3dEf7h/slots/2/data?format=csv&bundle=false&component_id=cmp_a0000000&revision=3&spec_id=spec_aid&content_version=cv_1`,
        ],
    );
});

test("a slot file's call deadline covers its whole body unless the read streams it", async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    // `AbortSignal.timeout` on the mocked clock, so the call deadline ticks.
    t.mock.method(AbortSignal, 'timeout', (ms: number) => {
        const controller = new AbortController();

        setTimeout(() => controller.abort(new DOMException('late', 'TimeoutError')), ms);

        return controller.signal;
    });

    const settle = () => new Promise((resolve) => setImmediate(resolve));
    // A body that sends its headers and then stalls, and errors when the
    // call's signal aborts, as fetch's does.
    const { backend, calls } = backendOf(({ signal }) =>
        contractExempt(
            new Response(
                new ReadableStream<Uint8Array>({
                    start: (body) =>
                        signal?.addEventListener('abort', () => body.error(signal.reason)),
                }),
            ),
            'a body only the code under test reads',
        ),
    );

    for (const stream of [false, true]) {
        const res = await readSlotFile(backend, 'Ab3dEf7h', 2, {
            format: 'json',
            bundle: 'false',
            stream,
        });
        let failed: unknown;

        void bodyText(res).catch((error: unknown) => {
            failed = error;
        });
        t.mock.timers.tick(36_000);
        await settle();

        assert.equal(calls.at(-1)?.signal?.aborted, !stream, String(stream));
        assert.equal(failed instanceof SharesError && failed.code, !stream && 'backend_timeout');
    }
});

test('first-party share operations preserve the caller and send owner proof only on deletion', async () => {
    const { backend, calls } = backendOf((call) => {
        if (call.method === 'POST') return CREATED(call);
        if (call.method === 'DELETE') return new Response(null, { status: 204 });
        if (call.url.includes('/history'))
            return Response.json(
                { id: RECORD.id, served: [], next: null },
                { headers: { 'cache-control': 'no-store' } },
            );
        if (call.url.includes('/data'))
            return new Response('year,value', {
                headers: {
                    'content-type': 'text/csv',
                    'cache-control': 'no-cache',
                    etag: '"rows"',
                },
            });
        return Response.json(
            {
                ...componentRead('cmp_00000000000000000000000001', 3, DATASET_FRAME),
                frame: DATASET_FRAME,
                freshness: 'current',
                retention: null,
            },
            { headers: { 'cache-control': 'no-cache', etag: '"card"' } },
        );
    });
    const site = {
        ...backend,
        fetch: async (): Promise<Response> => assert.fail('a share call without the site proof'),
    };
    const made = await createShare(site, CREATE_BODY);
    assert.deepEqual(await readShareHistory(site, made.id), { served: [], next: null });
    await readSlotCard(site, made.id, 1);
    const csv = await readSlotFile(site, made.id, 1, { format: 'csv', bundle: 'false' });
    assert.equal(await csv.text(), 'year,value');
    await takeDown(site, made.id, made.writeToken);
    assert.deepEqual(
        calls.map(({ method, url }) => [method, url]),
        [
            ['POST', APIS + '/internal/presentation/shares'],
            ['GET', PRIVATE_PATH + '/history?limit=100'],
            ['GET', PRIVATE_PATH + '/slots/1'],
            ['GET', PRIVATE_PATH + '/slots/1/data?format=csv&bundle=false'],
            ['DELETE', PRIVATE_PATH],
        ],
    );
    for (const { method, headers } of calls) {
        assert.equal(headers.get('x-dfo-caller'), 'ip:test');
        assert.equal(
            headers.get('x-dfo-write-token'),
            method === 'DELETE' ? made.writeToken : null,
        );
    }
});
