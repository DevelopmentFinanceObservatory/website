/**
 * `useLiveCards`, driven through hookRuntime.ts: the reference of a card a
 * fill draws replaces the one the page sent, so its download names the card
 * and frame it shows. The hook is bundled with `react` aliased to
 * hookRuntime.ts and `@` to `src`.
 */
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { after, before, test } from 'node:test';

import { build } from 'esbuild';

import type { useLiveCards as UseLiveCards } from '../../../components/organisms/Studio/hooks/useLiveCards.ts';
import type { ServedCard } from '../../share/servedCard.ts';
import { sharedCardAddress } from '../cardDownload.ts';
import { componentReadOf } from '../liveBackend.ts';
import { heldDataCard } from '../liveCards.ts';
import { DATASET_FRAME, MOVED_FRAME, slotRead } from './fixtures/component-read.ts';
import type { renderHook as RenderHook } from './hookRuntime.ts';

const REPO = join(import.meta.dirname, '../../../..');

let out: string;
let useLiveCards: typeof UseLiveCards;
let renderHook: typeof RenderHook;

before(async () => {
    out = await mkdtemp(join(tmpdir(), 'use-live-cards-'));

    const file = join(out, 'useLiveCards.mjs');

    await build({
        stdin: {
            contents: [
                "export { useLiveCards } from '@/components/organisms/Studio/hooks/useLiveCards';",
                "export { renderHook } from './src/lib/studio/test/hookRuntime.ts';",
            ].join('\n'),
            resolveDir: REPO,
            loader: 'ts',
        },
        absWorkingDir: REPO,
        bundle: true,
        platform: 'node',
        format: 'esm',
        outfile: file,
        alias: { '@': './src', react: './src/lib/studio/test/hookRuntime.ts' },
        logLevel: 'error',
    });

    ({ useLiveCards, renderHook } = await import(pathToFileURL(file).href));
});

after(async () => {
    await rm(out, { recursive: true, force: true });
});

const CARD = { component_id: 'cmp_a', revision: 2 };
// The frame the Library's artifact page served for card c1.
const PIN = { card: CARD, frame: DATASET_FRAME };

test("a fill that falls back from a refused pin to the live card replaces the card's download reference", async (t) => {
    const asked: string[] = [];

    // The refresh route's answer after the pinned read was refused: the
    // slot's live card, drawn on MOVED_FRAME.
    t.mock.method(globalThis, 'fetch', async (url: string) => {
        asked.push(url);

        return Response.json({
            status: 'redrawn',
            card: componentReadOf(slotRead('cmp_a', 2, DATASET_FRAME, MOVED_FRAME)).card,
            frame: MOVED_FRAME,
            freshness: 'current',
        });
    });

    // A standalone embed whose server left c1 held with its pin, and drew
    // c2 from its slot.
    const drawn: ServedCard = {
        shareId: 'Ab3dEf7h',
        cardId: 'c2',
        slot: 2,
        card: { component_id: 'cmp_b', revision: 1 },
        frame: DATASET_FRAME,
        mode: 'live',
        shareRevision: 4,
        freshness: 'current',
    };
    const share = {
        id: 'Ab3dEf7h',
        live: true,
        undrawn: [],
        pins: { c1: PIN },
        pinPolicy: 'follow' as const,
        drawn: ['c2'],
        unreadable: [],
        lost: [],
        slots: { c1: 1, c2: 2 },
        served: { c2: drawn },
    };
    const widgets = [
        heldDataCard({ kind: 'chart', id: 'c1', turn: 1, chartType: 'line' }, CARD),
        heldDataCard({ kind: 'chart', id: 'c2', turn: 1, chartType: 'line' }, drawn.card),
    ];
    const hook = renderHook(() => useLiveCards(share, widgets));

    // Before the answer, the held card downloads what its slot serves.
    assert.equal(sharedCardAddress(share, 'c1', hook.result().live)?.pin, undefined);

    await hook.settle();

    const { live, widgets: shown } = hook.result();

    assert.deepEqual(asked, [
        `/api/share/Ab3dEf7h/cards/c1/refresh?slot=1&component_id=cmp_a&revision=2&spec_id=${DATASET_FRAME.spec_id}&content_version=${DATASET_FRAME.content_version}&fallback=live`,
    ]);
    assert.ok(shown[0]?.kind === 'chart' && shown[0].series.length > 0);
    // The card shows MOVED_FRAME, and its download names it, not the pin.
    assert.deepEqual(sharedCardAddress(share, 'c1', live)?.pin, {
        card: CARD,
        frame: MOVED_FRAME,
    });
    assert.deepEqual(live?.served['c1'], {
        shareId: 'Ab3dEf7h',
        cardId: 'c1',
        slot: 1,
        card: CARD,
        frame: MOVED_FRAME,
        mode: 'live',
        shareRevision: null,
        freshness: 'current',
    });
    // The card the server drew keeps the reference the page sent.
    assert.deepEqual(live?.served['c2'], drawn);

    hook.unmount();
});

test('a card that shows as moved on offers no download, whether the server or a fill found it moved', async (t) => {
    // The refresh route's answer for c2's pin under `hold`: the slot no
    // longer serves the frame.
    t.mock.method(globalThis, 'fetch', async () =>
        Response.json({ status: 'error', code: 'frame_not_served' }),
    );

    const drawn: ServedCard = {
        shareId: 'Ab3dEf7h',
        cardId: 'c3',
        slot: 3,
        card: { component_id: 'cmp_c', revision: 1 },
        frame: DATASET_FRAME,
        mode: 'live',
        shareRevision: 4,
        freshness: 'current',
    };
    // A Library artifact's embed: the server found c1's pin moved on, left
    // c2 held with its pin, and drew c3.
    const share = {
        id: 'Ab3dEf7h',
        live: true,
        undrawn: [],
        pins: { c2: { ...PIN, card: { component_id: 'cmp_b', revision: 1 } } },
        pinPolicy: 'hold' as const,
        drawn: ['c3'],
        unreadable: [],
        lost: ['c1'],
        slots: { c1: 1, c2: 2, c3: 3 },
        served: { c3: drawn },
    };
    const widgets = ['c1', 'c2', 'c3'].map((id) =>
        heldDataCard({ kind: 'chart', id, turn: 1, chartType: 'line' }, CARD),
    );
    const hook = renderHook(() => useLiveCards(share, widgets));

    await hook.settle();

    const { live } = hook.result();

    assert.deepEqual(
        ['c1', 'c2', 'c3'].map((id) => sharedCardAddress(share, id, live)),
        [
            { shareId: 'Ab3dEf7h', cardId: 'c1', slot: 1, live: true, lost: true },
            { shareId: 'Ab3dEf7h', cardId: 'c2', slot: 2, live: true, lost: true },
            {
                shareId: 'Ab3dEf7h',
                cardId: 'c3',
                slot: 3,
                live: true,
                pin: { card: drawn.card, frame: DATASET_FRAME },
            },
        ],
    );

    hook.unmount();
});
