import assert from 'node:assert/strict';
import test from 'node:test';

import type { SharedView } from '../liveCards.ts';
import {
    embedFootAck,
    embedFootMessage,
    embedImageRequest,
    embedImageResult,
    embedPinsOfQuery,
    hostEmbedPath,
    isEmbedFootAck,
    isEmbedImageRequest,
    pinnedRecordSlots,
    readEmbedFoot,
    readEmbedImageResult,
    withEmbedPins,
} from '../embedHost.ts';
import { embedHeightMessage } from '../embedHeight.ts';

test('each side reads the foot, the ack and the image messages, and nothing else', () => {
    const foot = { note: 'Live data through 2023', strip: 28, image: true };

    assert.deepEqual(readEmbedFoot(embedFootMessage(foot)), foot);
    assert.deepEqual(readEmbedFoot(embedFootMessage({ note: null, strip: 0, image: false })), {
        note: null,
        strip: 0,
        image: false,
    });
    assert.equal(isEmbedFootAck(embedFootAck()), true);
    assert.equal(readEmbedImageResult(embedImageResult(true)), true);
    assert.equal(readEmbedImageResult(embedImageResult(false)), false);
    assert.equal(isEmbedImageRequest(embedImageRequest()), true);

    const strangers = [
        null,
        'dfo:embed-foot',
        embedHeightMessage(440),
        embedImageRequest(),
        embedFootAck(),
        { type: 'dfo:embed-foot', note: 3, strip: 28, image: true },
        { type: 'dfo:embed-foot', note: null, strip: 0 },
        { type: 'dfo:embed-foot', note: null, image: true },
        { type: 'dfo:embed-foot', note: null, strip: -1, image: true },
        { type: 'dfo:embed-image-result', ok: 'yes' },
    ];

    for (const data of strangers) {
        assert.equal(readEmbedFoot(data), null, JSON.stringify(data));
        assert.equal(readEmbedImageResult(data), null, JSON.stringify(data));
    }

    assert.equal(isEmbedImageRequest(embedFootMessage(foot)), false);
    assert.equal(isEmbedFootAck(embedFootMessage(foot)), false);
    assert.equal(isEmbedFootAck(embedImageRequest()), false);
});

test('a page of the site frames the embed with its foot left to the page', () => {
    assert.equal(hostEmbedPath('abc123'), '/embed/abc123?foot=host');
});

const PIN = {
    card: { component_id: 'cmp_a', revision: 2 },
    frame: { spec_id: 'spec&1', content_version: 'v=2' },
};

// A live view whose cards c1 and c2 slots 1 and 2 draw.
const liveView = {
    id: 'abc123',
    kind: 'canvas',
    live: true,
    undrawn: [],
    drawn: [],
    unreadable: [],
    slots: { c1: 1, c2: 2 },
    servedAt: {},
} as unknown as SharedView;

// The `pin` values of an embed path, as the embed page reads its query.
const pinsOfPath = (path: string) =>
    embedPinsOfQuery(new URL(path, 'https://site.example').searchParams.getAll('pin'));

test('the embed draws each live card on the pin its path names, and a malformed pin live', () => {
    const path = hostEmbedPath('abc123', { c1: PIN });

    assert.equal(new URL(path, 'https://site.example').searchParams.get('foot'), 'host');
    assert.deepEqual(pinsOfPath(path), { c1: PIN });
    assert.deepEqual(withEmbedPins(liveView, pinsOfPath(path)).pins, { c1: PIN });

    const whole = JSON.parse(
        new URL(path, 'https://site.example').searchParams.get('pin') ?? '',
    ) as Record<string, unknown>;
    const malformed = [
        'not json',
        'null',
        '3',
        '"c2"',
        JSON.stringify({ ...whole, card: 'c2', revision: 0 }),
        JSON.stringify({ ...whole, card: 'c2', revision: '2' }),
        JSON.stringify({ ...whole, card: 'c2', revision: 1.5 }),
        JSON.stringify({ ...whole, card: 'c2', spec_id: '' }),
        JSON.stringify({ ...whole, card: 'c2', content_version: undefined }),
        JSON.stringify({ ...whole, card: 'c2', component_id: 7 }),
        JSON.stringify({ ...whole, card: '' }),
    ];

    for (const value of malformed) {
        // Each bad value beside a good one is dropped alone.
        assert.deepEqual(embedPinsOfQuery([value, JSON.stringify(whole)]), { c1: PIN }, value);
    }

    assert.deepEqual(embedPinsOfQuery(undefined), {});
    assert.deepEqual(embedPinsOfQuery(JSON.stringify(whole)), { c1: PIN });

    // A pin of a card no slot draws, or of a snapshot, changes nothing.
    for (const [view, pins] of [
        [liveView, { c3: PIN, toString: PIN }],
        [{ ...liveView, live: false }, { c1: PIN }],
    ] as const) {
        assert.equal(withEmbedPins(view, pins), view);
    }
});

test("the embed's count names the pinned frame for a pinned card's slot, and the record's for the rest", () => {
    const recorded = { spec_id: 'spec_new', content_version: 'v3' };
    const slots = [
        { slot: 1, card: { component_id: 'cmp_a', revision: 3, frame: recorded } },
        { slot: 2, card: { component_id: 'cmp_b', revision: 1, frame: recorded } },
        { slot: 3, card: null },
    ];

    assert.deepEqual(pinnedRecordSlots(slots, withEmbedPins(liveView, { c1: PIN })), [
        { slot: 1, card: { ...PIN.card, frame: PIN.frame } },
        slots[1],
        slots[2],
    ]);
    assert.deepEqual(pinnedRecordSlots(slots, liveView), slots);
});
