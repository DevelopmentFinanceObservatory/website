/**
 * The card cache under Next's own incremental cache, as `next start` builds
 * it with no custom cache handler: the file-system handler, with its memory
 * store and its 2 MiB limit on one entry, which `nextCacheStub.ts` stands in
 * for elsewhere. A card at the size cap must fit, or dfo-apis draws it
 * again for every view.
 */
import assert from 'node:assert/strict';
import { AsyncLocalStorage } from 'node:async_hooks';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';

import type { SharesBackend } from '../../chat/apisShares.ts';
import { etagReply } from '../../test/etagReply.ts';
import type { SlotTarget } from '../cardLoad.ts';
import { LARGE_POINTS, LARGE_SERIES, largeSlotRead } from './fixtures/largeCard.ts';
import { storeFetches } from '../../test/contractBodies.ts';

// Next's server puts AsyncLocalStorage on globalThis before its modules load
// (next/dist/server/node-environment-baseline).
Object.assign(globalThis, { AsyncLocalStorage });

const { IncrementalCache } = await import('next/dist/server/lib/incremental-cache/index.js');
const { nodeFs } = await import('next/dist/server/lib/node-fs-methods.js');
const { cachedCardLoad } = await import('../cardLoad.ts');
const { heldDataCard } = await import('../../studio/liveCards.ts');

let dist: string;
const warnings: unknown[][] = [];
const warn = console.warn;

before(async () => {
    dist = await mkdtemp(join(tmpdir(), 'card-cache-'));
    // As next-server.js builds it for a request outside minimal mode.
    Object.assign(globalThis, {
        __incrementalCache: new IncrementalCache({
            fs: nodeFs,
            dev: false,
            requestHeaders: {},
            allowedRevalidateHeaderKeys: undefined,
            minimalMode: false,
            // The handler writes entries beside it, in `../cache/fetch-cache`.
            serverDistDir: join(dist, 'server'),
            fetchCacheKeyPrefix: '',
            maxMemoryCacheSize: 50 * 1024 * 1024,
            flushToDisk: true,
            previewProps: {
                previewModeId: 'card-cache-test',
                previewModeSigningKey: '',
                previewModeEncryptionKey: '',
            },
            prerenderManifest: {
                version: 4,
                routes: {},
                dynamicRoutes: {},
                notFoundRoutes: [],
                preview: {
                    previewModeId: 'card-cache-test',
                    previewModeSigningKey: '',
                    previewModeEncryptionKey: '',
                },
            },
            locales: undefined,
            CurCacheHandler: undefined,
        }),
    });
    // Next logs an entry it refuses to store as a warning.
    console.warn = (...args: unknown[]) => warnings.push(args);
});

after(async () => {
    console.warn = warn;
    await rm(dist, { recursive: true, force: true });
});

const CARD = { component_id: 'cmp_big00000', revision: 2 };
const held = heldDataCard({ kind: 'chart', id: 'c1', turn: 1, chartType: 'line' }, CARD);

/** A dfo-apis whose slot reads answer a card at the size cap after
 *  `delayMs`. `reads` counts them, less those it answers 304. */
const apisOf = (delayMs = 5) => {
    const reads: string[] = [];
    const body = JSON.stringify(largeSlotRead(CARD.component_id));
    const backend: SharesBackend = {
        base: 'https://apis.example',
        nameCaller: () => {},
        ...storeFetches(async (input, init) => {
            await new Promise((resolve) => setTimeout(resolve, delayMs));

            const answer = await etagReply(
                init,
                new Response(body, { headers: { 'content-type': 'application/json' } }),
            );

            if (answer.status !== 304) {
                reads.push(String(input));
            }

            return answer;
        }),
    };

    return { backend, reads, bytes: Buffer.byteLength(body) };
};

test("a card at the size cap is stored in Next's cache, so a second view only confirms it", async () => {
    const { backend, reads } = apisOf();
    const target: SlotTarget = { slot: 1, card: CARD, frame: null };
    const first = await cachedCardLoad(backend, 'Ab3dEf7h', target, held);

    assert.ok(first.state === 'drawn');
    assert.equal(first.widget.kind === 'chart' && first.widget.data?.rows.length, 12_000);
    assert.equal(LARGE_SERIES * LARGE_POINTS, 12_000);

    const second = await cachedCardLoad(backend, 'Ab3dEf7h', target, held);

    assert.deepEqual(second, first);
    assert.equal(reads.length, 1);
    assert.deepEqual(warnings, []);
});

test('eight cold views of one card at once draw it once', async () => {
    const { backend, reads } = apisOf(20);
    // Another share, so no entry of the test above answers.
    const target: SlotTarget = { slot: 1, card: CARD, frame: null };
    const loads = await Promise.all(
        Array.from({ length: 8 }, () => cachedCardLoad(backend, 'Zz9yXx8w', target, held)),
    );

    assert.deepEqual(new Set(loads.map((load) => load.state)), new Set(['drawn']));
    assert.equal(reads.length, 1);

    await cachedCardLoad(backend, 'Zz9yXx8w', target, held);

    assert.equal(reads.length, 1);
});
