import assert from 'node:assert/strict';
import test, { beforeEach } from 'node:test';

// Before cardLoad.ts, which loads next/cache.
import { nextCache } from '../../test/nextCacheStub.ts';

import type { SharesBackend } from '../../chat/apisShares.ts';
import { heldDataCard } from '../../studio/liveCards.ts';
import { DATASET_FRAME } from '../../studio/test/fixtures/component-read.ts';
import { etagReply } from '../../test/etagReply.ts';
import { cachedCardLoad, loadCards, type SlotTarget } from '../cardLoad.ts';
import { UNCONFIRMED_CARD_MAX_AGE_MS } from '../readBudgets.ts';
import { LARGE_POINTS, LARGE_SERIES, largeSlotRead } from './fixtures/largeCard.ts';
import { storeFetches } from '../../test/contractBodies.ts';
import { contractExempt } from '../../test/contractReplies.ts';

beforeEach(nextCache.clear);

// The most `IncrementalCache.set` stores for one entry: the length of the
// entry's JSON, 2 MiB.
const NEXT_ENTRY_LIMIT = 2 * 1024 * 1024;

const SHARE = 'Ab3dEf7h';
const CARD = { component_id: 'cmp_big00000', revision: 2 };
const LIVE: SlotTarget = { slot: 1, card: CARD, frame: null };
const held = heldDataCard({ kind: 'chart', id: 'c1', turn: 1, chartType: 'line' }, CARD);

/** A dfo-apis whose slot reads answer `reply` after `delayMs`. `reads`
 *  counts them, less those it answers 304. */
const apisOf = (reply: () => Response, delayMs = 5) => {
    const reads: string[] = [];
    const backend: SharesBackend = {
        base: 'https://apis.example',
        nameCaller: () => {},
        ...storeFetches(async (input, init) => {
            await new Promise((resolve) => setTimeout(resolve, delayMs));

            const answer = await etagReply(init, reply());

            if (answer.status !== 304) {
                reads.push(String(input));
            }

            return answer;
        }),
    };

    return { backend, reads };
};

test('a card at the size cap is cached in one entry of its values, well under the cache limit', async () => {
    const body = largeSlotRead(CARD.component_id);
    const { backend, reads } = apisOf(() => Response.json(body));
    const first = await cachedCardLoad(backend, SHARE, LIVE, held);

    assert.ok(first.state === 'drawn' && first.widget.kind === 'chart');
    assert.equal(first.widget.data?.rows.length, LARGE_SERIES * LARGE_POINTS);

    const entries = [...nextCache.stored.values()];

    assert.equal(entries.length, 1);

    // What Next measures against its limit: the entry's JSON, whose body is
    // the stored value's own JSON.
    const size = JSON.stringify(entries[0]).length;
    const upstream = JSON.stringify(body).length;

    assert.ok(size < NEXT_ENTRY_LIMIT / 2, `${size} characters`);
    assert.ok(size < 1.5 * upstream, `${size} characters for ${upstream} upstream`);

    // A second view draws the card from the entry, which dfo-apis confirms.
    const second = await cachedCardLoad(backend, SHARE, LIVE, held);

    assert.deepEqual(second, first);
    assert.equal(reads.length, 1);
});

test('concurrent cold reads of one card make one request, and a failure reaches every caller and is kept nowhere', async () => {
    let failing = true;
    const { backend, reads } = apisOf(() =>
        failing
            ? Response.json({ code: 'service_unavailable', retryable: true }, { status: 503 })
            : Response.json(largeSlotRead(CARD.component_id)),
    );
    const eight = () =>
        Promise.all(Array.from({ length: 8 }, () => cachedCardLoad(backend, SHARE, LIVE, held)));

    const failed = await eight();

    assert.equal(reads.length, 1);
    assert.deepEqual(new Set(failed.map((load) => load.state)), new Set(['unavailable']));
    assert.equal(nextCache.stored.size, 0);

    failing = false;

    const drawn = await eight();

    assert.equal(reads.length, 2);
    assert.deepEqual(new Set(drawn.map((load) => load.state)), new Set(['drawn']));

    // Another frame of the card is another reference, read on its own.
    const named = { ...LIVE, frame: DATASET_FRAME };

    await Promise.all([
        cachedCardLoad(backend, SHARE, named, held, { named: true }),
        cachedCardLoad(backend, SHARE, LIVE, held),
    ]);

    assert.equal(reads.length, 3);
});

test('a joined read runs under its own deadline: a caller that stops waiting leaves it to fill the cache for the others, and the last one to leave stops it', async () => {
    const reads: AbortSignal[] = [];
    const backendOf = (signal: AbortSignal): SharesBackend => ({
        base: 'https://apis.example',
        nameCaller: () => {},
        signal,
        ...storeFetches(async (_input, init) => {
            const upstream = init?.signal as AbortSignal;

            // A read that confirms an entry is answered at once.
            if (new Headers(init?.headers).has('if-none-match')) {
                return new Response(null, { status: 304, headers: { etag: '"a1"' } });
            }

            reads.push(upstream);
            await new Promise((resolve, reject) => {
                const timer = setTimeout(resolve, 200);

                upstream.addEventListener('abort', () => {
                    clearTimeout(timer);
                    reject(upstream.reason);
                });
            });

            return Response.json(largeSlotRead(CARD.component_id), {
                headers: { etag: '"a1"' },
            });
        }),
    });
    // A share page's 4 s budget and a Library fill's 10 s, shortened.
    const [page, fill] = await Promise.all([
        cachedCardLoad(backendOf(AbortSignal.timeout(50)), SHARE, LIVE, held),
        cachedCardLoad(backendOf(AbortSignal.timeout(10_000)), SHARE, LIVE, held),
    ]);

    assert.equal(reads.length, 1);
    assert.deepEqual(
        [page.state, page.state === 'unavailable' && page.code],
        ['unavailable', 'backend_timeout'],
    );
    assert.equal(fill.state, 'drawn');
    assert.equal(reads[0]?.aborted, false);
    assert.equal(nextCache.stored.size, 1);

    // The entry answers the next view, once confirmed.
    assert.equal(
        (await cachedCardLoad(backendOf(AbortSignal.timeout(50)), SHARE, LIVE, held)).state,
        'drawn',
    );
    assert.equal(reads.length, 1);

    // Another card, whose every caller stops waiting: the read is stopped.
    const other = { ...LIVE, slot: 2 };
    const loads = await Promise.all([
        cachedCardLoad(backendOf(AbortSignal.timeout(20)), SHARE, other, held),
        cachedCardLoad(backendOf(AbortSignal.timeout(40)), SHARE, other, held),
    ]);

    assert.deepEqual(new Set(loads.map((load) => load.state)), new Set(['unavailable']));
    assert.equal(reads.length, 2);
    assert.equal(reads[1]?.aborted, true);
    assert.equal(nextCache.stored.size, 1);
});

test('a copy of the module, as each route Next bundles holds one, joins the reads in flight of the others', async () => {
    const { backend, reads } = apisOf(() => Response.json(largeSlotRead(CARD.component_id)), 20);
    const copy = (await import(
        `../cardLoad.ts?copy=${Date.now()}`
    )) as typeof import('../cardLoad.ts');

    assert.notEqual(copy.cachedCardLoad, cachedCardLoad);

    const loads = await Promise.all([
        cachedCardLoad(backend, SHARE, LIVE, held),
        copy.cachedCardLoad(backend, SHARE, LIVE, held),
    ]);

    assert.deepEqual(
        loads.map(({ state }) => state),
        ['drawn', 'drawn'],
    );
    assert.equal(reads.length, 1);
});

test("a live reply of another card than the target's is drawn and stored nowhere", async () => {
    const { backend, reads } = apisOf(() =>
        Response.json(largeSlotRead(CARD.component_id, CARD.revision + 1)),
    );
    const load = await cachedCardLoad(backend, SHARE, LIVE, held);

    assert.ok(load.state === 'drawn');
    assert.deepEqual(load.target.card, { ...CARD, revision: CARD.revision + 1 });
    assert.equal(nextCache.stored.size, 0);

    await cachedCardLoad(backend, SHARE, LIVE, held);

    assert.equal(reads.length, 2);
});

// A slot whose card a first view cached, and what dfo-apis then answers a read
// that names the entry's ETag. `view` confirms by 20 ms.
const cachedView = async () => {
    const etag = '"a1"';
    const asked: (string | null)[] = [];
    const slot: { reply: (signal: AbortSignal) => Promise<Response> } = {
        reply: async () => new Response(null, { status: 304, headers: { etag } }),
    };
    const backend: SharesBackend = {
        base: 'https://apis.example',
        nameCaller: () => {},
        ...storeFetches(async (_input, init) => {
            const named = new Headers(init?.headers).get('if-none-match');

            asked.push(named);

            return named
                ? slot.reply(init?.signal as AbortSignal)
                : Response.json(largeSlotRead(CARD.component_id), { headers: { etag } });
        }),
    };
    const view = () =>
        cachedCardLoad(backend, SHARE, LIVE, held, { confirm: AbortSignal.timeout(20) });
    const first = await view();

    assert.equal(first.state, 'drawn');
    assert.deepEqual(await view(), first);
    assert.deepEqual(asked, [null, etag]);

    return { slot, view, first };
};

const refusal =
    (status: number, code: string, extra = {}) =>
    async () =>
        Response.json({ code, retryable: status !== 404, ...extra }, { status });

// Answers nothing until its read is stopped.
const hung = (signal: AbortSignal) =>
    new Promise<Response>((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason));
    });

test('a cached card dfo-apis withdraws is not drawn, for the first view included', async () => {
    const { slot, view } = await cachedView();

    slot.reply = refusal(404, 'frame_unavailable', { cause: { code: 'revoked' } });
    assert.deepEqual(await view(), {
        state: 'refused',
        code: 'version_withdrawn',
        status: 410,
    });
});

for (const [label, reply] of [
    ['a timeout', hung],
    ['a 429', refusal(429, 'rate_limited')],
    ['a 503', refusal(503, 'service_unavailable')],
    [
        'a reply it cannot read',
        async () => contractExempt(new Response('<html>Bad gateway</html>'), "a proxy's page"),
    ],
] as const) {
    test(`a cached card is drawn through ${label} for an hour from its read, and not after`, async (t) => {
        t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-22T00:00:00Z') });

        const { slot, view, first } = await cachedView();

        slot.reply = reply;
        t.mock.timers.tick(UNCONFIRMED_CARD_MAX_AGE_MS);
        assert.deepEqual(await view(), first);

        // Past the hour no cut applies to the read, so a hung one is ended here.
        if (reply === hung) {
            slot.reply = async () => Promise.reject(new DOMException('late', 'TimeoutError'));
        }

        t.mock.timers.tick(1);
        assert.equal((await view()).state, 'unavailable');
    });
}

test('a stored withdrawal is asked about on every view, stands an hour without a verdict, and gives way to a served card', async (t) => {
    t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-22T00:00:00Z') });

    const etag = '"a1"';
    const revoked = refusal(404, 'frame_unavailable', { cause: { code: 'revoked' } });
    const down = refusal(503, 'service_unavailable');
    const serves = async () =>
        Response.json(largeSlotRead(CARD.component_id), { headers: { etag } });
    const asked: (string | null)[] = [];
    let reply: (signal: AbortSignal) => Promise<Response> = revoked;
    const backend: SharesBackend = {
        base: 'https://apis.example',
        nameCaller: () => {},
        ...storeFetches(async (_input, init) => {
            asked.push(new Headers(init?.headers).get('if-none-match'));

            return reply(init?.signal as AbortSignal);
        }),
    };
    const view = async (next: typeof reply) => {
        reply = next;

        const load = await cachedCardLoad(backend, SHARE, LIVE, held, {
            confirm: AbortSignal.timeout(20),
        });

        return load.state === 'drawn' ? load.state : 'code' in load && load.code;
    };

    for (const next of [revoked, revoked, down, hung]) {
        assert.equal(await view(next), 'version_withdrawn');
    }

    t.mock.timers.tick(UNCONFIRMED_CARD_MAX_AGE_MS);
    assert.equal(await view(down), 'version_withdrawn');
    t.mock.timers.tick(1);
    assert.equal(await view(down), 'service_unavailable');

    // The card is served again, and what was served stands from then on.
    nextCache.clear();
    assert.equal(await view(revoked), 'version_withdrawn');
    asked.length = 0;
    assert.equal(await view(serves), 'drawn');
    assert.equal(await view(down), 'drawn');
    assert.equal(await view(revoked), 'version_withdrawn');
    assert.deepEqual(asked, [null, etag, etag]);
});

test('a page of three cached cards asks about each on every view', async () => {
    let asked = 0;
    const { backend } = apisOf(() => {
        asked += 1;

        return Response.json(largeSlotRead(CARD.component_id), { headers: { etag: '"a1"' } });
    });
    const page = () =>
        loadCards(
            [1, 2, 3],
            (slot, signal, confirm) =>
                cachedCardLoad({ ...backend, signal }, SHARE, { ...LIVE, slot }, held, { confirm }),
            { deadlineMs: 5_000 },
        );

    for (const view of [1, 2, 3]) {
        const loads = await page();

        assert.deepEqual(new Set(loads.map((load) => load.state)), new Set(['drawn']));
        assert.equal(asked, 3 * view);
    }
});

test('a batch whose dfo-apis hangs draws every cached card inside its deadline', async () => {
    const { slot, view, first } = await cachedView();

    await view();
    slot.reply = hung;

    const loads = await loadCards(
        Array.from({ length: 12 }),
        (_item, signal, confirm) =>
            cachedCardLoad(
                {
                    base: 'https://apis.example',
                    nameCaller: () => {},
                    signal,
                    ...storeFetches((_input, init) => hung(init?.signal as AbortSignal)),
                },
                SHARE,
                LIVE,
                held,
                { confirm },
            ),
        { deadlineMs: 1_500 },
    );

    assert.deepEqual(new Set(loads.map(({ state }) => state)), new Set([first.state]));
});
