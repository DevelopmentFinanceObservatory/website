import assert from 'node:assert/strict';
import test from 'node:test';

import {
    clampEmbedHeight,
    embedContentOf,
    EMBED_HEIGHT_RANGE,
    embedHeightMessage,
    embedHeightRequest,
    embedHeightToSend,
    isEmbedHeightRequest,
    naturalEmbedHeight,
    readEmbedHeight,
} from '../embedHeight.ts';

test("an embed's natural height adds what sits outside its scroll container", () => {
    const cases = [
        { contentBottom: 900, boxHeight: 592, viewportHeight: 620, natural: 928 },
        { contentBottom: 700.4, boxHeight: 620, viewportHeight: 620, natural: 701 },
        { contentBottom: 472.297, boxHeight: 472.297, viewportHeight: 500, natural: 500 },
        {
            contentBottom: 272.3,
            boxHeight: 272.3,
            viewportHeight: 300,
            contentMin: 410.5,
            natural: 439,
        },
        {
            contentBottom: 600,
            boxHeight: 600,
            viewportHeight: 628,
            contentMin: 410.5,
            natural: 628,
        },
    ];

    for (const { natural, ...sizes } of cases) {
        assert.equal(naturalEmbedHeight(sizes), natural, JSON.stringify(sizes));
    }
});

test('a one-card embed measures the view it draws', () => {
    const cases = [
        { kind: 'chart', view: 'chart-bar', content: 'chart' },
        { kind: 'chart', view: 'chart-line', content: 'chart' },
        { kind: 'chart', view: 'chart-table', content: 'table' },
        { kind: 'table', view: 'chart-bar', content: 'chart' },
        { kind: 'table', view: 'chart-table', content: 'table' },
        { kind: 'table', view: null, content: 'table' },
        { kind: 'key_number', view: null, content: 'key_number' },
        { kind: 'text', view: null, content: 'other' },
    ] as const;

    for (const { content, ...card } of cases) {
        assert.equal(embedContentOf(card), content, JSON.stringify(card));
    }
});

test('a frame that follows the posted height settles at a height its start does not change', () => {
    // A live embed's container ends above a 27.7083px strip (rem(28) at a
    // fluid root font-size), laid out in 1/64px and read to three decimals.
    const boxOf = (viewportHeight: number) => Number((viewportHeight - 1773 / 64).toFixed(3));
    const contents = {
        fills: (box: number) => box,
        short: () => 316.656,
        tall: () => 900.4,
    };

    for (const [kind, contentOf] of Object.entries(contents)) {
        const settled = new Set<number>();

        for (let start = 300; start <= 1000; start += 7) {
            let viewportHeight = start;
            let sent: number | null = null;
            let posts = 0;

            for (;;) {
                const box = boxOf(viewportHeight);
                const height = embedHeightToSend({
                    natural: naturalEmbedHeight({
                        contentBottom: contentOf(box),
                        boxHeight: box,
                        viewportHeight,
                    }),
                    viewportHeight,
                    sent,
                });

                if (height === null) {
                    break;
                }

                posts += 1;
                assert.ok(posts <= 1, `${kind} from ${start} posts again at ${height}`);
                sent = height;
                viewportHeight = height;
            }

            if (posts > 0) {
                settled.add(viewportHeight);
            }
        }

        assert.deepEqual(
            [...settled],
            kind === 'fills' ? [] : kind === 'tall' ? [929] : [345],
            kind,
        );
    }
});

test('an embed posts when its content overflows or is below the height it last posted', () => {
    const cases = [
        { natural: 440, viewportHeight: 440, sent: null, posts: null },
        { natural: 300, viewportHeight: 440, sent: null, posts: null },
        { natural: 900, viewportHeight: 620, sent: null, posts: 900 },
        { natural: 1000, viewportHeight: 900, sent: 900, posts: 1000 },
        { natural: 900, viewportHeight: 900, sent: 900, posts: null },
        { natural: 700, viewportHeight: 900, sent: 900, posts: 700 },
        { natural: 400, viewportHeight: 620, sent: 700, posts: 400 },
        { natural: 898, viewportHeight: 900, sent: 900, posts: null },
        { natural: 897, viewportHeight: 900, sent: 900, posts: 897 },
        { natural: 500, viewportHeight: 620, sent: 400, posts: null },
    ];

    for (const { posts, ...state } of cases) {
        assert.equal(embedHeightToSend(state), posts, JSON.stringify(state));
    }
});

test('an embed answers only a height request', () => {
    assert.equal(isEmbedHeightRequest(embedHeightRequest()), true);
    assert.equal(isEmbedHeightRequest(embedHeightMessage(900)), false);
    assert.equal(isEmbedHeightRequest(null), false);
    assert.equal(isEmbedHeightRequest(embedHeightRequest().type), false);
});

test('a host reads only an embed height message with a positive finite height', () => {
    const cases: [unknown, number | null][] = [
        [embedHeightMessage(928), 928],
        [{ ...embedHeightMessage(928), extra: true }, 928],
        [{ type: 'other', height: 928 }, null],
        [{ type: embedHeightMessage(1).type, height: '928' }, null],
        [{ type: embedHeightMessage(1).type, height: Number.NaN }, null],
        [{ type: embedHeightMessage(1).type, height: Number.POSITIVE_INFINITY }, null],
        [{ type: embedHeightMessage(1).type, height: -5 }, null],
        [{ type: embedHeightMessage(1).type, height: 0 }, null],
        ['928', null],
        [null, null],
        [928, null],
    ];

    for (const [data, height] of cases) {
        assert.equal(readEmbedHeight(data), height, JSON.stringify(data));
    }
});

test('a requested height is held to the range in whole pixels', () => {
    const { min, max } = EMBED_HEIGHT_RANGE;

    assert.equal(clampEmbedHeight(min - 100), min);
    assert.equal(clampEmbedHeight(max + 1), max);
    assert.equal(clampEmbedHeight(min + 10.6), min + 11);
});
