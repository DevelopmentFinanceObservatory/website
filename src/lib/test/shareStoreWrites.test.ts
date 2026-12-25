/**
 * The component switches on the share store: V2_COMPONENT_SHARE_WRITES_ENABLED
 * gates making a page, and an owner's writes to a page they have follow
 * V2_COMPONENTS_ENABLED.
 */
import './serverModules.ts';

import assert from 'node:assert/strict';
import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { registerHooks } from 'node:module';
import test, { type TestContext } from 'node:test';
import {
    CACHE,
    COMPONENT_BASE,
    componentJson,
    datasetRef,
    problemReply,
} from './contractBodies.ts';
import { fakeClock } from './fakeClock.ts';
import type { SharesError } from '../chat/apisShares.ts';
import type { SavedConversation } from '../chat/history.ts';
import type { StudioShareRequest } from '../chat/shareMode.ts';
import { refusedCardsText } from '../components/refusedCards.ts';
import type { LibraryAdminDeps } from '../library/admin.ts';
import { readShareAnswer } from '../studio/shareDialog.ts';

const PAGE = 'comp_00000000000000000000000001';
const APIS = 'http://apis.test';

const stubs = new Map([
    ['next/cache', 'export const revalidateTag = () => {};'],
    ['next/headers', 'export const headers = async () => new Headers();'],
    // A share the store keeps no write token for.
    [
        '@/lib/db',
        `const none = { from: () => none, where: () => none, limit: () => none, then: (done) => done([]) };
        export const db = { select: () => none };`,
    ],
]);

registerHooks({
    resolve(specifier, context, nextResolve) {
        const stub = stubs.get(specifier);

        return stub
            ? { url: `data:text/javascript,${encodeURIComponent(stub)}`, shortCircuit: true }
            : nextResolve(specifier, context);
    },
});

process.env.SEARCH_API_BASE = APIS;
process.env.DFO_TOKEN_ISSUER = 'https://site.test';
process.env.DFO_TOKEN_SIGNING_KEY = JSON.stringify({
    ...generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ format: 'jwk' }),
    kid: 'website-test',
});
process.env.V2_VISITOR_TOKENS_ENABLED = 'true';
process.env.CALLER_HMAC_KEY = 'test-hmac-key';
delete process.env.V2_COMPONENT_SHARE_WRITES_ENABLED;

const { getLibraryComponent, makeShare, sharesBackendFor, slotDepsFor, writeOwnShare } =
    await import('../chat/shareStore.ts');
const { buildStudioShare, studioShareRefusal } = await import('../chat/studioShare.ts');
const { makeStudioShare } = await import('../chat/makeStudioShare.ts');
const { publish } = await import('../library/admin.ts');
const { GUEST_COOKIE, issueGuestCookie } = await import('../tokens/guest.ts');

test('an owner withdraws and fixes a component page while new pages are paused', async (t) => {
    const calls: string[] = [];

    t.mock.method(globalThis, 'fetch', async (input: string | URL, init?: RequestInit) => {
        const { pathname } = new URL(input);
        const method = init?.method ?? 'GET';

        calls.push(`${method} ${pathname}`);

        return method === 'DELETE'
            ? new Response(null, { status: 204, headers: { 'cache-control': CACHE.noStore } })
            : componentJson(
                  {
                      ...COMPONENT_BASE,
                      id: PAGE,
                      kind: 'page',
                      items: [],
                      live: false,
                  },
                  { headers: { etag: '"6f6e65"' } },
              );
    });

    const write = (action: 'snapshot' | 'delete') =>
        writeOwnShare(new Headers(), { shareId: PAGE, userId: 'owner', action });

    process.env.V2_COMPONENTS_ENABLED = 'true';

    for (const [action, method] of [
        ['snapshot', 'PATCH'],
        ['delete', 'DELETE'],
    ] as const) {
        assert.equal(await write(action), 'done');
        assert.ok(calls.splice(0).includes(`${method} /v2/components/${PAGE}`), action);
    }

    // A new share still takes the v1 store.
    await makeShare(new Headers(), null, {
        kind: 'canvas',
        latest: true,
        title: 'T',
        cards: [{ component_id: PAGE, revision: 1 }],
        payload: {},
    }).catch(() => undefined);
    assert.deepEqual(calls.splice(0), ['POST /api/presentation/shares']);

    delete process.env.V2_COMPONENTS_ENABLED;
    assert.equal(await write('delete'), 'not_found');
    assert.deepEqual(calls, []);
});

test("a change made during an owner's write can be outlived by a second try", async (t) => {
    process.env.V2_COMPONENTS_ENABLED = 'true';
    t.after(() => delete process.env.V2_COMPONENTS_ENABLED);
    t.mock.method(globalThis, 'fetch', async (_input: string | URL, init?: RequestInit) =>
        init?.method === 'PATCH'
            ? problemReply(
                  412,
                  'edit_conflict',
                  {},
                  { etag: '"74776f"', 'cache-control': CACHE.componentWrite },
              )
            : componentJson(
                  { ...COMPONENT_BASE, id: PAGE, kind: 'page', items: [], live: true },
                  { headers: { etag: '"6f6e65"' } },
              ),
    );

    await assert.rejects(
        writeOwnShare(new Headers(), { shareId: PAGE, userId: 'owner', action: 'snapshot' }),
        { code: 'edit_conflict', status: 412, retryable: true },
    );
});

test('a retried submit makes one page, and two shares of the same cards make two', async (t) => {
    const card = 'comp_0000000000000000000000000C';
    const source = {
        dataset: datasetRef('spec_00000000000000000000000000000061'),
        version: 'cv_00000000000000000000000000000061',
    };
    type Made = {
        id: string;
        kind: string;
        revision: number;
        items?: string[];
        title?: string;
        source?: object;
    };
    const made = new Map<string, Made>([
        [card, { ...COMPONENT_BASE, id: card, kind: 'line', title: 'Aid', source }],
    ]);
    const byKey = new Map<string, { id: string; body: string }>();
    let failPublish = true;

    // dfo-apis' creates, each under the key its caller sends.
    t.mock.method(globalThis, 'fetch', async (input: string | URL, init?: RequestInit) => {
        const { pathname } = new URL(input);
        const headers = new Headers(init?.headers);
        const sent = init?.body ? JSON.parse(String(init.body)) : null;

        if (init?.method === 'POST') {
            const key = headers.get('idempotency-key') ?? '';
            const body = String(init.body);
            const earlier = byKey.get(key);

            if (!/^[A-Za-z0-9_-]{16,128}$/.test(key)) {
                return problemReply(400, 'request_invalid');
            }

            if (earlier) {
                return earlier.body === body
                    ? componentJson(made.get(earlier.id), {
                          headers: { location: `/v2/components/${earlier.id}` },
                      })
                    : problemReply(422, 'idempotency_key_reused');
            }

            const id = `comp_${String(made.size).padStart(26, '0')}`;

            byKey.set(key, { id, body });
            // A create names its dataset by id, and the answer by reference.
            made.set(id, {
                ...COMPONENT_BASE,
                ...(sent.kind === 'page' && { live: true }),
                ...sent,
                ...(sent.source && {
                    source: { ...sent.source, dataset: datasetRef(sent.source.dataset) },
                }),
                id,
            });

            return componentJson(made.get(id), { status: 201 });
        }

        const id = pathname.split('/').at(-1)!;
        const found = made.get(id)!;

        if (init?.method === 'PATCH') {
            if (sent.published && failPublish) {
                return problemReply(503, 'service_unavailable');
            }

            made.set(id, {
                ...found,
                revision: found.revision + 1,
                ...(sent.fix ? { live: false } : { published: true }),
            });

            return componentJson(made.get(id));
        }

        return componentJson(
            {
                ...found,
                ...(new URL(input).searchParams.has('expand') && {
                    items: found.items?.map((item) => made.get(item)),
                }),
            },
            { headers: { etag: `"${found.revision}"` } },
        );
    });

    Object.assign(process.env, {
        V2_COMPONENTS_ENABLED: 'true',
        V2_COMPONENT_SHARE_WRITES_ENABLED: 'true',
    });
    t.after(() => {
        delete process.env.V2_COMPONENTS_ENABLED;
        delete process.env.V2_COMPONENT_SHARE_WRITES_ENABLED;
    });

    const guest = {
        cookie: `${GUEST_COOKIE}=${issueGuestCookie('test-hmac-key')}`,
        'x-forwarded-for': '203.0.113.7',
    };
    const submit = (key?: string, title = 'Canvas') =>
        makeShare(new Headers({ ...guest, ...(key && { 'idempotency-key': key }) }), null, {
            kind: 'canvas',
            latest: false,
            title,
            cards: [{ component_id: card, revision: 1 }],
            payload: {
                widgets: [
                    { id: 'chart', kind: 'chart', chartType: 'line', slot: 0 },
                    { id: 'one', kind: 'text', body: 'Note' },
                    { id: 'two', kind: 'text', body: 'Note' },
                ],
            },
        });
    const pages = () => [...made.values()].filter(({ kind }) => kind === 'page').length;
    const notes = () => [...made.values()].filter(({ kind }) => kind === 'note').length;

    await assert.rejects(submit('first-share-key'), { code: 'service_unavailable' });
    failPublish = false;

    const first = await submit('first-share-key');

    assert.deepEqual(await submit('first-share-key'), first);
    assert.deepEqual([pages(), notes()], [1, 2]);

    const second = await submit('second-share-key');

    assert.notEqual(second.id, first.id);
    assert.deepEqual([pages(), notes()], [2, 4]);

    // Another body under one key is another page, and so is a request that
    // sends no key.
    await submit('second-share-key', 'Renamed');
    await submit();
    await submit();
    assert.equal(pages(), 5);
});

const V1 = 'cmp_1';
const V2 = 'comp_0000000000000000000000000A';
const chartOf = (id: string, component_id: string) => ({
    kind: 'chart',
    id,
    turn: 1,
    chartType: 'line',
    title: 'Aid',
    categories: ['2024'],
    series: [{ label: 'Kenya', values: [1] }],
    ref: { component_id, revision: 1 },
});

// A canvas of two cards side by side, which no component page holds, so a snapshot stores both.
const boardOf = (refs: readonly [string, string], removedIds: string[] = []) =>
    ({
        id: 'conv',
        sessionId: null,
        title: 'T',
        updatedAt: 1,
        messages: [],
        activity: [],
        turnCount: 1,
        pinnedIds: [],
        removedIds,
        layout: {},
        order: [[['first'], ['second']]],
        textCards: [],
        widgets: [chartOf('first', refs[0]), chartOf('second', refs[1])],
    }) as unknown as SavedConversation;

type Way = StudioShareRequest['kind'] | 'library';

/** Shares a snapshot of `saved` as its route does, and answers the refusal, or null. */
const shareAs = async (
    way: Way,
    saved: SavedConversation,
): Promise<{
    status: number;
    code: string;
    cards?: object[];
    dataWithdrawn?: true;
} | null> => {
    if (way === 'library') {
        const answer = await publish(
            new Request('https://site.test/api/library/artifacts', {
                method: 'POST',
                headers: { host: 'site.test', origin: 'https://site.test' },
                body: JSON.stringify({
                    publishKey: randomUUID(),
                    title: 'Aid',
                    description: 'Aid.',
                    topics: ['Health'],
                    share: { kind: 'canvas', mode: 'snapshot', conversation: saved },
                }),
            }),
            {
                user: async () => ({ id: 'admin', email: 'a@one.org', emailVerified: true }),
                store: {
                    publishTarget: async () => ({ earlier: null, slugHeld: false }),
                    listTopics: async () => ['Health'],
                },
                shares: sharesBackendFor,
            } as unknown as LibraryAdminDeps,
        );

        return answer.ok ? null : answer.json();
    }

    const request = {
        // A page cannot keep a card's size, so a card share stores the card.
        saved: way === 'card' ? { ...saved, ratios: { second: 2 } } : saved,
        kind: way,
        cardId: 'second',
        mode: 'snapshot' as const,
    };
    const share = await buildStudioShare(slotDepsFor(new Headers()), request);

    assert.ok(!(share instanceof Response));

    return makeStudioShare(request, share, (body) => makeShare(new Headers(), null, body)).then(
        () => null,
        (error: SharesError) => studioShareRefusal(request, error).json(),
    );
};

type SentPayload = {
    widgets: { id: string; ref: { component_id: string } }[];
    activity: { tools: { widgetId?: string }[] }[];
};

/** dfo-apis, which refuses each create with `refusalOf` the place of the card `second` in the payload
 *  it was sent, or makes the share when there is none. The list it answers holds every request it
 *  was sent. */
const sharesDoor = (
    t: TestContext,
    refusalOf?: (place: number, payload: SentPayload) => object,
) => {
    const calls: string[] = [];

    t.mock.method(globalThis, 'fetch', async (input: string | URL, init?: RequestInit) => {
        calls.push(`${init?.method ?? 'GET'} ${new URL(input).pathname}`);

        const sent = JSON.parse(String(init?.body));

        return refusalOf
            ? Response.json(
                  refusalOf(
                      sent.payload.widgets.findIndex(({ id }: { id: string }) => id === 'second'),
                      sent.payload,
                  ),
                  { status: 404 },
              )
            : Response.json({ id: 'Ab3dEf7h', write_token: sent.write_token }, { status: 201 });
    });
    Object.assign(process.env, {
        ADMIN_EMAILS: 'a@one.org',
        V2_COMPONENTS_ENABLED: 'true',
        V2_COMPONENT_SHARE_WRITES_ENABLED: 'true',
    });
    t.after(() => {
        delete process.env.ADMIN_EMAILS;
        delete process.env.V2_COMPONENTS_ENABLED;
        delete process.env.V2_COMPONENT_SHARE_WRITES_ENABLED;
    });

    return calls;
};

const REVOKED = {
    code: 'frame_unavailable',
    cause: { code: 'revoked', entities: [], truncated: false },
    retryable: false,
};
const CREATE = 'POST /api/presentation/shares';
const REFS = { v1: [V1, V1], v2: [V2, V2], mixed: [V1, V2] } as const;

for (const [way, cards, place] of [
    ['canvas', 'v2', 'on'],
    ['canvas', 'mixed', 'on'],
    ['card', 'v2', 'on'],
    ['conversation', 'v2', 'on'],
    ['conversation', 'v2', 'off'],
    ['conversation', 'mixed', 'on'],
    ['conversation', 'mixed', 'off'],
    ['library', 'v1', 'on'],
] as const) {
    const saved = boardOf(REFS[cards], place === 'off' ? ['second'] : []);
    const label = `a ${way} share of ${cards} cards, one withdrawn and ${place} the canvas`;

    test(`${label}, is one create, whose refusal names the card`, async (t) => {
        // An issue names the card by its id, or only by its place in the payload sent.
        for (const [member, beyond] of [
            [{ member: 'second' }, false],
            [{}, false],
            [{}, true],
        ] as const) {
            const calls = sharesDoor(t, (index) => ({
                ...REVOKED,
                issues: [
                    { pointer: `/payload/widgets/${index}`, ...member },
                    ...(beyond ? [{ pointer: '/payload' }] : []),
                ],
            }));
            const refusal = await shareAs(way, saved);

            assert.deepEqual([refusal?.status, refusal?.code], [422, 'share_cards_refused']);
            assert.deepEqual(refusal?.cards, [
                {
                    cause: 'unavailable',
                    id: 'second',
                    title: 'Aid',
                    ...(place === 'off' && { offCanvas: true }),
                },
            ]);
            assert.equal(refusal?.dataWithdrawn, beyond || undefined);
            assert.deepEqual(calls, [CREATE]);
            t.mock.restoreAll();
        }
    });

    test(`${label}, says data was withdrawn when the refusal names no card`, async (t) => {
        // A slot card at fault gives no `issues`.
        for (const issues of [[{ pointer: '/payload' }], undefined]) {
            const calls = sharesDoor(t, () => ({ ...REVOKED, issues }));

            assert.equal((await shareAs(way, saved))?.code, 'share_data_withdrawn');
            assert.deepEqual(calls, [CREATE]);
            t.mock.restoreAll();
        }
    });
}

test('a chat whose step made the withdrawn card is told of no other data', async (t) => {
    const saved = {
        ...boardOf(REFS.v2),
        activity: [{ turn: 1, tools: [{ id: 'step', name: 'Chart', args: 'x', widgetId: V2 }] }],
    } as unknown as SavedConversation;

    // dfo-apis names a withdrawn card, and `/payload` when a step of the payload made it.
    sharesDoor(t, (place, { widgets, activity }) => ({
        ...REVOKED,
        issues: [
            { pointer: `/payload/widgets/${place}`, member: widgets[place]?.id },
            ...(activity.some(({ tools }) =>
                tools.some(({ widgetId }) => widgetId === widgets[place]?.ref.component_id),
            )
                ? [{ pointer: '/payload' }]
                : []),
        ],
    }));

    const answer = readShareAnswer(false, await shareAs('conversation', saved));

    assert.ok('refusal' in answer && answer.refusal.code === 'share_cards_refused');
    assert.equal(answer.refusal.dataWithdrawn, true);

    const chat = refusedCardsText(answer.refusal, true);

    assert.match(chat, /"Aid"/);
    assert.doesNotMatch(chat, /other data/i);
    // The canvas holds the named card, so it is refused unless the card is left out.
    assert.match(chat, /canvas alone, without the cards named/);
    assert.match(refusedCardsText(answer.refusal, false), /other data/i);
});

test('a stored share dfo-apis takes is made with one create and no component read', async (t) => {
    const calls = sharesDoor(t);

    assert.equal(await shareAs('conversation', boardOf(REFS.v2)), null);
    assert.deepEqual(calls, [CREATE]);
});

test('a Library publish of v1 and v2 cards, which have no slots in common, sends nothing', async (t) => {
    const calls = sharesDoor(t);
    const refusal = await shareAs('library', boardOf(REFS.mixed));

    assert.equal(refusal?.code, 'request_invalid');
    // The publish body itself was taken.
    assert.equal('pointer' in refusal, false);
    assert.deepEqual(calls, []);
});

test("a Library page waits for its component's own read, and its preview for no longer than it says", async (t) => {
    t.mock.method(console, 'error', () => {});

    const components = process.env.V2_COMPONENTS_ENABLED;

    process.env.V2_COMPONENTS_ENABLED = 'true';
    t.after(() => {
        if (components === undefined) delete process.env.V2_COMPONENTS_ENABLED;
        else process.env.V2_COMPONENTS_ENABLED = components;
    });

    const clock = fakeClock(t);

    t.mock.method(globalThis, 'fetch', (_input: string | URL, init?: RequestInit) =>
        clock.after(
            5_000,
            () =>
                componentJson({
                    ...COMPONENT_BASE,
                    id: PAGE,
                    kind: 'page',
                    items: [],
                    live: false,
                }),
            init?.signal,
        ),
    );

    const page = await clock.run(getLibraryComponent(PAGE));
    const preview = await clock.run(
        getLibraryComponent(PAGE, { expand: false, deadlineMs: 3_000 }),
    );

    assert.deepEqual([page.value !== 'withdrawn' && page.value?.id, page.elapsed], [PAGE, 5_000]);
    assert.deepEqual([preview.value, preview.elapsed], [null, 3_000]);
});
