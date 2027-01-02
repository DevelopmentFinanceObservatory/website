/**
 * `shareDialog.ts`: the links of the Studio share dialog. What the site's
 * answer to a new share means, which cards a share holds, and how a live
 * link is offered or withdrawn.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { actionKeys } from '../../actionKeys.ts';
import type { SavedConversation } from '../../chat/history.ts';
import type { ShareMode, StudioShareKind } from '../../chat/shareMode.ts';
import {
    canvasLinkText,
    earlierLinks,
    guestLinkText,
    openShareLink,
    readShareAnswer,
    removeShare,
    type SharedCard,
    sharedDataCards,
    type ShareLink,
    shareLinkKey,
    shareModeFor,
    sharesOwnWords,
    type ShareMint,
    snapshotShare,
    withdrawalText,
} from '../shareDialog.ts';

const CARDS: SharedCard[] = [
    { id: 'cmp_a', title: 'Aid to Ghana' },
    { id: 'cmp_b', title: 'Debt service' },
    { id: 'cmp_c', title: 'Remittances' },
];

// The site as the dialog meets it: `mint` is what creating the share comes
// to. Every share the dialog asks for is recorded.
const site = (mint: ShareMint) => {
    const created: [StudioShareKind, string | undefined, ShareMode][] = [];
    const open = async (kind: StudioShareKind, mode: ShareMode, cardId?: string) => {
        const reported: ShareLink[] = [];

        await openShareLink(
            {
                createShare: async (kind, cardId, mode) => {
                    created.push([kind, cardId, mode]);

                    return mint;
                },
                keys: actionKeys(),
            },
            { kind, cardId, mode },
            (link) => reported.push(link),
        );

        return reported;
    };

    return { open, created };
};

test('a link is kept apart by kind, card, and mode', () => {
    const keys = [
        shareLinkKey('canvas', undefined, 'live'),
        shareLinkKey('canvas', undefined, 'snapshot'),
        shareLinkKey('conversation', undefined, 'snapshot'),
        shareLinkKey('card', 'cmp_a', 'live'),
        shareLinkKey('card', 'cmp_a', 'snapshot'),
        shareLinkKey('card', 'cmp_b', 'live'),
    ];

    assert.equal(new Set(keys).size, keys.length);
});

test('the mode choice is offered for a canvas or a card only, and only when live is on offer', () => {
    const kinds = ['conversation', 'canvas', 'card', null] as const;

    // Off: no choice anywhere, and every link is a snapshot whatever was
    // chosen.
    assert.deepEqual(
        kinds.map((kind) => shareModeFor(false, kind, 'live')),
        kinds.map(() => ({ choice: false, mode: 'snapshot' })),
    );
    assert.deepEqual(
        kinds.map((kind) => shareModeFor(true, kind, 'live')),
        [
            { choice: false, mode: 'snapshot' },
            { choice: true, mode: 'live' },
            { choice: true, mode: 'live' },
            { choice: false, mode: 'snapshot' },
        ],
    );
    assert.deepEqual(shareModeFor(true, 'canvas', 'snapshot'), { choice: true, mode: 'snapshot' });
});

test("the site's answer to a new share is its id or the refusal it names", () => {
    const rows: [boolean, unknown, unknown][] = [
        [true, { id: 'Ab12Cd34', title: 'T' }, { id: 'Ab12Cd34' }],
        // A snapshot's answer gives the moment its data dates from.
        [
            true,
            { id: 'Ab12Cd34', title: 'T', servedAt: '2026-10-31T09:15:00Z' },
            { id: 'Ab12Cd34', servedAt: '2026-10-31T09:15:00Z' },
        ],
        [true, { id: 'Ab12Cd34', servedAt: 42 }, { id: 'Ab12Cd34' }],
        [
            true,
            { id: 'comp_00000000000000000000000001', shareCode: 'Ab12Cd34' },
            { id: 'comp_00000000000000000000000001', shareCode: 'Ab12Cd34' },
        ],
        [
            true,
            { id: 'comp_00000000000000000000000001', shareCode: '/s/elsewhere' },
            { id: 'comp_00000000000000000000000001' },
        ],
        [
            false,
            {
                code: 'live_cards_blocked',
                retryable: false,
                cards: [
                    { id: 'cmp_b', reason: 'missing_ref' },
                    { id: 'cmp_c', reason: 'unsupported_frame' },
                ],
            },
            { refusal: { code: 'live_cards_blocked', cardIds: ['cmp_b', 'cmp_c'] } },
        ],
        [
            false,
            { code: 'live_too_many_cards', retryable: false, limit: 20, count: 23 },
            { refusal: { code: 'live_too_many_cards', limit: 20, count: 23 } },
        ],
        [
            false,
            {
                code: 'share_page_limits',
                retryable: false,
                limits: [
                    { cause: 'view', id: 'cmp_b', title: 'Debt service' },
                    { cause: 'theme' },
                    { cause: 'unknown' },
                ],
            },
            {
                refusal: {
                    code: 'share_page_limits',
                    limits: [{ cause: 'view', title: 'Debt service' }, { cause: 'theme' }],
                },
            },
        ],
        [
            false,
            { code: 'share_page_limits', retryable: false, limits: [] },
            { refusal: { code: 'not_retryable' } },
        ],
        [
            false,
            {
                code: 'share_cards_refused',
                retryable: false,
                dataWithdrawn: true,
                cards: [
                    { cause: 'rows', id: 'cmp_b', title: 'Debt service', offCanvas: true },
                    { cause: 'a later cause', id: 'cmp_c', title: 'Aid' },
                ],
            },
            {
                refusal: {
                    code: 'share_cards_refused',
                    dataWithdrawn: true,
                    cards: [
                        { cause: 'rows', title: 'Debt service', offCanvas: true },
                        { cause: 'refused', title: 'Aid' },
                    ],
                },
            },
        ],
        [false, { code: 'share_limit' }, { refusal: { code: 'share_limit' } }],
        [
            false,
            { code: 'idempotency_key_reused', retryable: false },
            { refusal: { code: 'idempotency_key_reused' } },
        ],
        // A refusal a second try would meet again, as its `retryable` says.
        [
            false,
            { code: 'payload_too_large', retryable: false },
            { refusal: { code: 'payload_too_large' } },
        ],
        [
            false,
            { code: 'share_refused', retryable: false, upstream_code: 'binding_invalid' },
            { refusal: { code: 'share_refused' } },
        ],
        [
            false,
            { code: 'account_deleting', retryable: false },
            { refusal: { code: 'not_retryable' } },
        ],
        [false, { code: 'share_refused', retryable: true }, { refusal: { code: 'failed' } }],
        [
            false,
            { code: 'share_data_withdrawn', retryable: false },
            { refusal: { code: 'share_data_withdrawn' } },
        ],
        [false, { code: 'payload_too_large' }, { refusal: { code: 'failed' } }],
        // What a second try can outlive, and every answer outside the contract.
        [
            false,
            { code: 'transient_unavailable', retryable: true },
            { refusal: { code: 'failed' } },
        ],
        [false, { code: 'unauthorized' }, { refusal: { code: 'failed' } }],
        // The old `{ error }` body is no longer read.
        [false, { error: 'share_limit' }, { refusal: { code: 'failed' } }],
        [false, { code: 'live_cards_blocked', cards: [] }, { refusal: { code: 'failed' } }],
        [false, null, { refusal: { code: 'failed' } }],
        [true, { title: 'no id' }, { refusal: { code: 'failed' } }],
    ];

    for (const [ok, body, expected] of rows) {
        assert.deepEqual(readShareAnswer(ok, body), expected);
    }
});

test('a share holds the data cards its kind keeps, under the titles their owner sees', () => {
    const chart = (id: string, title: string) => ({
        kind: 'chart' as const,
        id,
        turn: 1,
        chartType: 'line' as const,
        title,
        categories: [],
        series: [],
    });
    const saved: SavedConversation = {
        id: 'conv',
        sessionId: null,
        title: 'T',
        updatedAt: 1,
        messages: [],
        widgets: [
            chart('cmp_a', 'Made title A'),
            chart('cmp_b', 'Made title B'),
            chart('cmp_gone', 'Removed'),
            { kind: 'text', id: 'note', turn: 1, title: 'Note', body: 'Words' },
        ],
        turnCount: 1,
        pinnedIds: [],
        removedIds: ['cmp_gone'],
        layout: {},
        textCards: [{ kind: 'text', id: 'text', title: 'Text', body: 'Words' }],
        titles: { cmp_b: 'Owner title B' },
    };
    const titleOf = (widget: { kind: string }) =>
        'title' in widget ? String(widget.title) : 'untitled';

    assert.deepEqual(sharedDataCards(saved, 'canvas', undefined, titleOf), [
        { id: 'cmp_a', title: 'Made title A' },
        { id: 'cmp_b', title: 'Owner title B' },
    ]);
    assert.deepEqual(sharedDataCards(saved, 'card', 'cmp_b', titleOf), [
        { id: 'cmp_b', title: 'Owner title B' },
    ]);
    assert.deepEqual(sharedDataCards(saved, 'card', 'text', titleOf), []);
});

test('a share holds its owner’s words when a data card in it has their title or note', () => {
    const chart = (id: string) => ({ kind: 'chart', id, turn: 1, title: 'Made title' });
    const saved = (words: Pick<SavedConversation, 'titles' | 'notes'>) =>
        ({
            id: 'c1',
            sessionId: 's1',
            title: 'Renamed chat',
            updatedAt: 1,
            messages: [],
            widgets: [chart('cmp_a'), chart('cmp_b'), chart('cmp_off')],
            turnCount: 1,
            pinnedIds: [],
            removedIds: ['cmp_off'],
            layout: {},
            textCards: [{ kind: 'text', id: 'text', title: 'Text', body: 'Words' }],
            ...words,
        }) as unknown as SavedConversation;

    // [the words, then whether the canvas, card a, card b and the chat hold them]
    for (const [words, ...held] of [
        [{}, false, false, false, false],
        [{ titles: { cmp_a: 'Aid fell by 20%' } }, true, true, false, true],
        [{ notes: { cmp_b: 'Down a fifth' } }, true, false, true, true],
        // A card off the canvas is still part of the chat.
        [{ titles: { cmp_off: 'Aid fell by 20%' } }, false, false, false, true],
        // A card the chat no longer holds, and a text card.
        [{ titles: { cmp_old: 'Old' }, notes: { text: 'Note' } }, false, false, false, false],
    ] as const) {
        assert.deepEqual(
            [
                sharesOwnWords(saved(words), 'canvas', undefined),
                sharesOwnWords(saved(words), 'card', 'cmp_a'),
                sharesOwnWords(saved(words), 'card', 'cmp_b'),
                sharesOwnWords(saved(words), 'conversation', undefined),
            ],
            held,
            JSON.stringify(words),
        );
    }
});

test('a link is ready as soon as the share exists, in the mode it was made in', async () => {
    for (const mode of ['snapshot', 'live'] as const) {
        const { open, created } = site({ id: 'Link0001', cards: CARDS });

        // The site checked a live share's cards before it made the share, so
        // the dialog reports the link once, with nothing more to ask.
        assert.deepEqual(await open('canvas', mode), [{ status: 'ready', id: 'Link0001', mode }]);
        assert.deepEqual(created, [['canvas', undefined, mode]]);
    }
});

test('a share the site refuses to make is withdrawn, failed, limited or refused', async () => {
    const rows: [ShareMint, ShareLink][] = [
        [
            { refusal: { code: 'live_cards_blocked', cardIds: ['cmp_c', 'cmp_a'] }, cards: CARDS },
            {
                status: 'withdrawn',
                withdrawal: { reason: 'cards', cards: [CARDS[0]!, CARDS[2]!] },
            },
        ],
        [
            { refusal: { code: 'live_too_many_cards', limit: 20, count: 23 }, cards: CARDS },
            { status: 'withdrawn', withdrawal: { reason: 'limit', limit: 20, count: 23 } },
        ],
        [
            {
                refusal: {
                    code: 'share_page_limits',
                    limits: [{ cause: 'view', title: 'Debt service' }],
                },
            },
            {
                status: 'withdrawn',
                withdrawal: { reason: 'page', limits: [{ cause: 'view', title: 'Debt service' }] },
            },
        ],
        [
            {
                refusal: {
                    code: 'share_cards_refused',
                    cards: [{ cause: 'unavailable', title: 'Aid' }],
                    dataWithdrawn: true,
                },
            },
            {
                status: 'refused',
                reason: 'cards',
                cards: [{ cause: 'unavailable', title: 'Aid' }],
                dataWithdrawn: true,
            },
        ],
        [{ refusal: { code: 'failed' } }, { status: 'failed' }],
        [{ refusal: { code: 'share_limit' } }, { status: 'limited' }],
        [{ refusal: { code: 'payload_too_large' } }, { status: 'refused', reason: 'too_large' }],
        [{ refusal: { code: 'canvas_empty' } }, { status: 'refused', reason: 'empty' }],
        [{ refusal: { code: 'share_refused' } }, { status: 'refused', reason: 'refused' }],
        [{ refusal: { code: 'share_data_withdrawn' } }, { status: 'refused', reason: 'withdrawn' }],
        [{ refusal: { code: 'not_retryable' } }, { status: 'refused', reason: 'refused' }],
    ];

    for (const [mint, expected] of rows) {
        assert.deepEqual(await site(mint).open('canvas', 'live'), [expected]);
    }
});

test('the dialog describes the kind of link its share is', () => {
    const page = 'comp_00000000000000000000000001';
    const says = (id: string | undefined, mode: 'live' | 'snapshot') => {
        const { link, embed } = canvasLinkText(id, mode);

        return [link, embed].map((text) => [
            /Observatory's theme/.test(text),
            /layout|follows/.test(text),
        ]);
    };

    // A component page has the site's theme. A live one keeps the canvas's layout, and a snapshot
    // may have none.
    for (const mode of ['live', 'snapshot'] as const) {
        assert.deepEqual(says(page, mode), [
            [true, mode === 'live'],
            [true, mode === 'live'],
        ]);
        // A v1 share keeps the canvas's layout and theme.
        assert.deepEqual(says('Ab3dEf7h', mode), [
            [false, true],
            [false, true],
        ]);
        // No link yet, so neither is claimed.
        assert.deepEqual(says(undefined, mode), [
            [false, false],
            [false, false],
        ]);
    }

    assert.match(canvasLinkText(page, 'live').link, /one column on a narrow screen/);
    assert.notEqual(canvasLinkText(page, 'live').link, canvasLinkText(page, 'snapshot').link);
});

test('a guest is told how long a link shows its data, by what the link opens', () => {
    const page = 'comp_00000000000000000000000001';
    const until = (day: string) => [
        { code: 'not_kept', severity: 'warn', params: { expires_at: `${day}T00:00:00Z` } },
    ];
    const card = (id: string, warnings?: unknown) => ({
        kind: 'table',
        id,
        turn: 1,
        info: { warnings },
    });
    const conversation = {
        id: 'c',
        title: '',
        messages: [],
        layout: {},
        widgets: [
            card('a', until('2027-02-03')),
            card('b', until('2027-01-22')),
            card('c'),
            { kind: 'text', id: 'd', turn: 1, body: '' },
        ],
    } as unknown as SavedConversation;
    const says = (id: string | undefined, mode: ShareMode, cardId?: string) =>
        guestLinkText(id, mode, conversation, cardId ? 'card' : 'canvas', cardId);

    // The first of the days, and of all the data only where every card has one.
    const dated = { ...conversation, widgets: conversation.widgets.filter(({ id }) => id !== 'c') };

    assert.match(says(page, 'snapshot'), /^Some of .* until 22 January 2027\./);
    assert.match(
        guestLinkText(page, 'snapshot', dated, 'canvas', undefined),
        / all its data until 22 January 2027\./,
    );
    assert.match(says(page, 'snapshot', 'a'), / all its data until 3 February 2027\./);

    // No day where a card gives none, or where the link moves to newer data.
    for (const text of [
        says(page, 'snapshot', 'c'),
        says(page, 'live'),
        guestLinkText(page, 'snapshot', null, 'canvas', undefined),
    ]) {
        assert.match(text, /may stop showing/);
        assert.doesNotMatch(text, /2027/);
    }

    // A v1 share keeps its figures, and with no link yet nothing is claimed.
    for (const id of ['Ab3dEf7h', undefined]) {
        assert.doesNotMatch(says(id, 'snapshot'), /data/);
    }
});

test('a link made again repeats its key, until the key is refused or the dialog opens anew', async () => {
    const sent: string[] = [];
    let mint: ShareMint = { refusal: { code: 'failed' } };
    let keys = actionKeys();
    const reported: ShareLink[] = [];
    const open = (mode: ShareMode = 'live') =>
        openShareLink(
            {
                createShare: async (_kind, _cardId, _mode, key) => {
                    sent.push(key);

                    return mint;
                },
                keys,
            },
            { kind: 'canvas', cardId: undefined, mode },
            (link) => reported.push(link),
        );

    await open();
    mint = { refusal: { code: 'idempotency_key_reused' } };
    await open();
    mint = { id: 'Link0001', cards: [] };
    await open();
    await open('snapshot');
    keys = actionKeys();
    await open();

    const [first, retried, ...rest] = sent;

    assert.equal(retried, first);
    assert.equal(new Set([first, ...rest]).size, 4);
    assert.ok(sent.every((key) => /^[A-Za-z0-9_-]{16,128}$/.test(key)));
    // The refusal leaves "Try again" on offer.
    assert.deepEqual(reported[1], { status: 'failed' });
});

test('the withdrawal sentence names every card in the way, and the limit with the count', () => {
    const text = withdrawalText({ reason: 'cards', cards: CARDS.slice(0, 2) }, false);

    assert.ok(text.includes('"Aid to Ghana"') && text.includes('"Debt service"'));
    assert.equal(text.includes('Remittances'), false);

    const limit = withdrawalText({ reason: 'limit', limit: 20, count: 23 }, false);

    assert.ok(limit.includes('20') && limit.includes('23'));

    const page = withdrawalText(
        {
            reason: 'page',
            limits: [
                { cause: 'view', title: 'Debt service' },
                { cause: 'title', title: 'x'.repeat(130) },
            ],
        },
        false,
    );

    assert.ok(page.includes('"Debt service"') && page.includes('…"'));
    assert.equal(page.includes('x'.repeat(61)), false);
});

test("a link is removed through the owner's DELETE, and one already gone counts as removed", async () => {
    for (const [status, body, outcome] of [
        [204, null, 'done'],
        [404, { code: 'not_found', retryable: false }, 'done'],
        [404, null, 'failed'],
        [401, { code: 'unauthorized', retryable: false }, 'refused'],
        [502, { code: 'transient_unavailable', retryable: true }, 'failed'],
    ] as const) {
        const requests: string[] = [];
        const fetcher: typeof fetch = async (input, init) => {
            requests.push(`${init?.method} ${String(input)}`);

            return new Response(body && JSON.stringify(body), { status });
        };

        assert.equal(await removeShare(fetcher, 'Live0006'), outcome, `${status} ${outcome}`);
        assert.deepEqual(requests, ['DELETE /api/share/Live0006']);
    }
});

test("the earlier links are the recorded ones the site says are the owner's, newest first", async () => {
    const marks = [
        { shareId: 'Chat0001', at: 1, messageIndex: 2 },
        { shareId: 'Gone0002', at: 2, messageIndex: 2, kind: 'canvas' as const },
        { shareId: 'page_3', at: 3, messageIndex: 2, kind: 'card' as const, title: 'Aid' },
    ];
    const read = (body: unknown, status = 200) => {
        const asked: string[] = [];

        return {
            asked,
            links: earlierLinks(async (input) => {
                asked.push(String(input));

                return Response.json(body, { status });
            }, marks),
        };
    };
    const { asked, links } = read({
        links: [{ id: 'Chat0001' }, { id: 'page_3', shareCode: 'Ab3dEf7h', mode: 'live' }],
    });

    assert.deepEqual(
        (await links)?.map(({ shareId, address, mode }) => [shareId, address, mode]),
        [
            ['page_3', 'Ab3dEf7h', 'live'],
            ['Chat0001', 'Chat0001', 'snapshot'],
        ],
    );
    assert.deepEqual(asked, ['/api/share?id=page_3&id=Gone0002&id=Chat0001']);
    assert.equal(await read({ code: 'unauthorized' }, 401).links, null);
});

test("a live link is made a snapshot through the owner's PATCH", async () => {
    const requests: string[] = [];
    const bodies: unknown[] = [];
    const fetcher: typeof fetch = async (input, init) => {
        requests.push(`${init?.method} ${String(input)}`);
        bodies.push(JSON.parse(String(init?.body)));

        return Response.json({ id: 'Live0006', mode: 'snapshot' });
    };

    assert.equal(await snapshotShare(fetcher, 'Live0006'), 'done');
    assert.deepEqual(requests, ['PATCH /api/share/Live0006']);
    assert.deepEqual(bodies, [{ mode: 'snapshot' }]);
    assert.equal(
        await snapshotShare(async () => new Response(null, { status: 404 }), 'x'),
        'failed',
    );

    for (const [code, retryable, outcome] of [
        ['share_refused', false, 'refused'],
        ['transient_unavailable', true, 'failed'],
    ] as const) {
        assert.equal(
            await snapshotShare(
                async () => Response.json({ code, retryable }, { status: 502 }),
                'x',
            ),
            outcome,
        );
    }
});
