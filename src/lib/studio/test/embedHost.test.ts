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
    readEmbedFoot,
    readEmbedImageResult,
    shareRevisionOfQuery,
    withEmbedPins,
    withShareRevision,
} from '../embedHost.ts';
import { embedHeightMessage } from '../embedHeight.ts';
import { LIVE_SHARE_MAX_DATA_CARDS } from '../slotCards.ts';

test('each side reads the foot, the ack and the image messages, and nothing else', () => {
    const foot = {
        note: 'Data may not be the latest',
        stale: true,
        strip: 28,
        image: true,
        revision: null,
    };
    const lost = { note: null, stale: false, strip: 0, image: false, revision: 4 };

    assert.deepEqual(readEmbedFoot(embedFootMessage(foot)), foot);
    assert.deepEqual(readEmbedFoot(embedFootMessage(lost)), lost);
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
        { type: 'dfo:embed-foot', note: null, strip: 0, image: true, revision: 0 },
        { type: 'dfo:embed-foot', note: null, strip: 0, image: true, revision: '4' },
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

test('a Library page reloads at the share revision its embed found a card moved on under, and reads no other value as one', () => {
    const href = withShareRevision('https://site.example/library/aid?share_revision=2#cards', 4);

    assert.equal(href, 'https://site.example/library/aid?share_revision=4#cards');
    assert.equal(
        shareRevisionOfQuery(new URL(href).searchParams.get('share_revision') ?? undefined),
        4,
    );

    for (const value of [undefined, '', '0', '-1', '4.5', '04', 'x', ['4', '5']]) {
        assert.equal(shareRevisionOfQuery(value), 0, JSON.stringify(value));
    }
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
    lost: [],
    slots: { c1: 1, c2: 2 },
    served: {},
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

    const whole = new URL(path, 'https://site.example').searchParams.get('pin') ?? '';
    // `whole` with part `index` set to `part`.
    const withPart = (index: number, part: string) =>
        whole
            .split(',')
            .map((value, at) => (at === index ? part : value))
            .join(',');
    const malformed = [
        'not a pin',
        '',
        `${whole},extra`,
        whole.split(',').slice(0, 4).join(','),
        withPart(2, '0'),
        withPart(2, '02'),
        withPart(2, '1.5'),
        withPart(2, 'two'),
        withPart(3, ''),
        withPart(4, '%E0%A4%A'),
        withPart(0, ''),
    ];

    for (const value of malformed) {
        // Each bad value beside a good one is dropped alone.
        assert.deepEqual(embedPinsOfQuery([value, whole]), { c1: PIN }, value);
    }

    assert.deepEqual(embedPinsOfQuery(undefined), {});
    assert.deepEqual(embedPinsOfQuery(whole), { c1: PIN });

    // Every value a part holds comes back whole, the separator among them.
    const odd = {
        card: { component_id: 'cmp,a~1', revision: 12 },
        frame: { spec_id: 'spec,%2C&1', content_version: 'v=2 é' },
    };

    assert.deepEqual(pinsOfPath(hostEmbedPath('abc123', { 'c,1': odd })), { 'c,1': odd });

    // A pin of a card no slot draws, the server drew or found unreadable,
    // or of a snapshot, changes nothing.
    const unchanged: [SharedView, Record<string, typeof PIN>][] = [
        [liveView, { c3: PIN, toString: PIN }],
        [{ ...liveView, drawn: ['c1'] }, { c1: PIN }],
        [{ ...liveView, unreadable: ['c1'] }, { c1: PIN }],
        [{ ...liveView, lost: ['c1'] }, { c1: PIN }],
        [{ ...liveView, live: false }, { c1: PIN }],
    ];

    for (const [view, pins] of unchanged) {
        assert.equal(withEmbedPins(view, pins), view);
    }
});

test('a canvas at the live card cap pins every card in under 4 KiB of query', () => {
    // Ids at the long end of what the site and dfo-apis mint.
    const pins = Object.fromEntries(
        Array.from({ length: LIVE_SHARE_MAX_DATA_CARDS }, (_, index) => [
            `${'0'.repeat(34)}${String(index).padStart(2, '0')}`,
            {
                card: { component_id: `cmp_${'0'.repeat(22)}${index}`, revision: 999 },
                frame: {
                    spec_id: `spec_${'f'.repeat(32)}`,
                    content_version: `cv_${'2'.repeat(64)}`,
                },
            },
        ]),
    );
    const path = hostEmbedPath('Ab3dEf7h', pins);

    assert.equal(Object.keys(pinsOfPath(path)).length, LIVE_SHARE_MAX_DATA_CARDS);
    assert.ok(new URL(path, 'https://site.example').search.length < 4096, path);
});
