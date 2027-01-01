import type { ActionKeys } from '../actionKeys.ts';
import { asRecord } from '../asRecord.ts';
import type { SavedConversation, ShareMark } from '../chat/history.ts';
import type { ShareMode, StudioShareKind } from '../chat/shareMode.ts';
import { CANVAS_EMPTY_CODE, pruneForShare } from '../chat/sharePrune.ts';
import type { Widget } from '../chat/widgets.ts';
import {
    limitsText,
    type NamedLimit,
    PAGE_LIMITS_CODE,
    readLimits,
} from '../components/pageLimits.ts';
import { COMPONENT_ID, shareCodeOf } from '../components/paths.ts';
import {
    CARDS_REFUSED_CODE,
    DATA_WITHDRAWN_CODE,
    type CardsRefusal,
    readRefusedCards,
} from '../components/refusedCards.ts';
import { keptUntil, warningsOf } from '../search/v2/warnings.ts';
import { dataCardsOf } from './liveCards.ts';

/**
 * The Studio share dialog's links (`ShareModal`): one per share kind, card,
 * and mode, each made once per opening.
 *
 * A link is ready as soon as `POST /api/share` answers. The site checks a
 * live share's data cards before it makes the share. When they cannot show
 * live data, no share is made, and the refusal withdraws the link and names
 * the cards.
 *
 * The module has no React or path-alias dependency, so `node --test`
 * imports it.
 */

/** A data card a share holds: its widget id and the title its owner sees. */
export type SharedCard = { id: string; title: string };

/** Why the site made no share. `payload_too_large`, `share_refused`,
 *  `share_data_withdrawn`, and `not_retryable`, any other refusal that says so in `retryable`, are ones a
 *  second try would meet again. `idempotency_key_reused` is one a
 *  try under a new key outlives. `failed` is every fault a second
 *  try can outlive: the network, a 5xx, a session that lapsed. */
export type ShareRefusal =
    | { code: 'live_cards_blocked'; cardIds: string[] }
    | { code: 'live_too_many_cards'; limit: number; count: number }
    | { code: typeof PAGE_LIMITS_CODE; limits: NamedLimit[] }
    | ({ code: typeof CARDS_REFUSED_CODE } & CardsRefusal)
    | { code: 'share_limit' }
    | { code: typeof CANVAS_EMPTY_CODE }
    | { code: 'payload_too_large' }
    | { code: 'share_refused' }
    | { code: typeof DATA_WITHDRAWN_CODE }
    | { code: 'not_retryable' }
    | { code: 'idempotency_key_reused' }
    | { code: 'failed' };

/** What `POST /api/share` came to: the share's id, with what its address
 *  shows in place of the id (`shareCode`) when that is another, and the moment a
 *  snapshot's data dates from (`servedAt`, ISO) when the site gives one, or
 *  the refusal. */
export type ShareAnswer =
    { id: string; shareCode?: string; servedAt?: string } | { refusal: ShareRefusal };

/** A made share with the data cards it holds, or the refusal with the cards
 *  the share would have held. */
export type ShareMint = (ShareAnswer & { cards: SharedCard[] }) | { refusal: ShareRefusal };

/** Why a live link is not offered. `cards` names the ones that cannot
 *  show live data. `limit` is the cap on a live share's data cards. `page`
 *  names the parts of the canvas a live page cannot hold. */
export type Withdrawal =
    | { reason: 'cards'; cards: SharedCard[] }
    | { reason: 'limit'; limit: number; count: number }
    | { reason: 'page'; limits: NamedLimit[] };

/**
 * One link of the dialog. A key with no entry is being made. `ready`: the
 * link to copy, in the mode it has now. `withdrawn`: no link, and why.
 * `removed`: its owner took the link down in this opening.
 * `failed`: the share was not made and a second try may make it. `limited`:
 * this network has made today's shares (dfo-apis' share allowance).
 * `refused`: the share cannot be made as it stands, because it is too large,
 * its canvas is empty or dfo-apis refuses it, so no second try is offered. `cards` names the
 * cards dfo-apis refuses, and `withdrawn` is a refusal for withdrawn data that
 * names none.
 */
export type ShareLink =
    | { status: 'ready'; id: string; shareCode?: string; mode: ShareMode }
    | { status: 'withdrawn'; withdrawal: Withdrawal }
    | { status: 'removed' }
    | { status: 'failed' }
    | { status: 'limited' }
    | { status: 'refused'; reason: 'too_large' | 'withdrawn' | 'empty' | 'refused' }
    | ({ status: 'refused'; reason: 'cards' } & CardsRefusal);

/** The dialog's key for a link, which keeps one mode's link from showing for
 *  the other mode and one card's from showing for another. */
export const shareLinkKey = (
    kind: StudioShareKind,
    cardId: string | undefined,
    mode: ShareMode,
): string => `${kind}:${cardId ?? ''}:${mode}`;

/**
 * Whether the dialog offers the mode choice for a link of `kind`, and the
 * mode that link is made in. `offerLive` is false when the share would
 * hold no data card. When it is false, and for a conversation always, there
 * is no choice and the link is a snapshot.
 */
export const shareModeFor = (
    offerLive: boolean,
    kind: StudioShareKind | null,
    chosen: ShareMode,
): { choice: boolean; mode: ShareMode } => {
    const choice = offerLive && (kind === 'canvas' || kind === 'card');

    return { choice, mode: choice ? chosen : 'snapshot' };
};

const FAILED: ShareAnswer = { refusal: { code: 'failed' } };

/** The answer of `POST /api/share` for a Studio share, from the response's
 *  `ok` and its JSON body. */
export const readShareAnswer = (ok: boolean, answer: unknown): ShareAnswer => {
    const body = asRecord(answer);

    if (!body) {
        return FAILED;
    }

    if (ok) {
        const { id, servedAt } = body;

        if (typeof id !== 'string' || !id) {
            return FAILED;
        }

        const shareCode = shareCodeOf(body.shareCode);

        return {
            id,
            ...(shareCode && { shareCode }),
            ...(typeof servedAt === 'string' && servedAt && { servedAt }),
        };
    }

    // Every refusal is a problem document; its `code` says which.
    const { code, cards, limit, count } = body;

    if (code === 'live_cards_blocked' && Array.isArray(cards)) {
        const cardIds = cards.flatMap((card) => {
            const id = asRecord(card)?.['id'];

            return typeof id === 'string' ? [id] : [];
        });

        return cardIds.length ? { refusal: { code, cardIds } } : FAILED;
    }

    if (code === 'live_too_many_cards' && typeof limit === 'number' && typeof count === 'number') {
        return { refusal: { code, limit, count } };
    }

    if (code === PAGE_LIMITS_CODE) {
        const limits = readLimits(body.limits);

        return { refusal: limits.length ? { code, limits } : { code: 'not_retryable' } };
    }

    if (code === CARDS_REFUSED_CODE) {
        const refused = readRefusedCards(cards);

        return {
            refusal: refused.length
                ? {
                      code,
                      cards: refused,
                      ...(body['dataWithdrawn'] === true && { dataWithdrawn: true }),
                  }
                : { code: 'not_retryable' },
        };
    }

    if (code === 'share_limit' || code === 'idempotency_key_reused') {
        return { refusal: { code } };
    }

    // A permanent refusal says so in `retryable`.
    if (body['retryable'] !== false) {
        return FAILED;
    }

    return code === 'payload_too_large' ||
        code === 'share_refused' ||
        code === CANVAS_EMPTY_CODE ||
        code === DATA_WITHDRAWN_CODE
        ? { refusal: { code } }
        : { refusal: { code: 'not_retryable' } };
};

/**
 * The data cards a share of `kind` holds, with the titles their owner
 * sees: the cards the site checks when a live share is made and the ones a
 * viewer's page refreshes. `titleOf` is the title a card draws when its
 * owner set none.
 */
export const sharedDataCards = (
    saved: SavedConversation,
    kind: StudioShareKind,
    cardId: string | undefined,
    titleOf: (widget: Widget) => string,
): SharedCard[] =>
    dataCardsOf(pruneForShare(saved, kind, cardId)).map((widget) => ({
        id: widget.id,
        title: saved.titles?.[widget.id] ?? titleOf(widget),
    }));

/** What the dialog says when `sharesOwnWords`. */
export const OWN_WORDS_TEXT =
    'Your titles and notes are shared as you wrote them and do not change with the data. Check them before you share.';

/** Whether a share of `kind` holds a data card whose title or note its owner
 *  wrote. The words of a card the share leaves out do not count, and neither
 *  does a text card. */
export const sharesOwnWords = (
    saved: SavedConversation,
    kind: StudioShareKind,
    cardId: string | undefined,
): boolean => {
    const { widgets, titles, notes } = pruneForShare(saved, kind, cardId);

    return widgets.some(({ id, kind }) => kind !== 'text' && Boolean(titles?.[id] || notes?.[id]));
};

const withdrawalOf = (refusal: ShareRefusal, cards: SharedCard[]): Withdrawal | null => {
    switch (refusal.code) {
        case 'live_cards_blocked':
            return {
                reason: 'cards',
                cards: cards.filter((card) => refusal.cardIds.includes(card.id)),
            };
        case 'live_too_many_cards':
            return { reason: 'limit', limit: refusal.limit, count: refusal.count };
        case PAGE_LIMITS_CODE:
            return { reason: 'page', limits: refusal.limits };
        case CARDS_REFUSED_CODE:
        case 'share_limit':
        case CANVAS_EMPTY_CODE:
        case 'payload_too_large':
        case 'share_refused':
        case DATA_WITHDRAWN_CODE:
        case 'not_retryable':
        case 'idempotency_key_reused':
        case 'failed':
            return null;
    }
};

const shareUrl = (id: string): string => `/api/share/${encodeURIComponent(id)}`;

/** Turns the caller's own live share into a snapshot
 *  (`PATCH /api/share/[id]`). `blocked` is a snapshot some card cannot be
 *  saved in, `refused` any other answer that says a retry will not help, and
 *  `failed` a fault a second try can outlive. */
export const snapshotShare = async (
    fetcher: typeof fetch,
    id: string,
): Promise<'done' | 'blocked' | 'refused' | 'failed'> => {
    try {
        const response = await fetcher(shareUrl(id), {
            method: 'PATCH',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ mode: 'snapshot' }),
        });

        if (response.ok) return 'done';

        const body = asRecord(await response.json().catch(() => null));

        if (response.status === 400 && body?.code === 'snapshot_unavailable') {
            return 'blocked';
        }

        return body?.retryable === false ? 'refused' : 'failed';
    } catch {
        return 'failed';
    }
};

/** Takes down the caller's own share (`DELETE /api/share/[id]`). A share that
 *  is already gone is `done`, as after a try whose answer was lost. `refused`
 *  is any other answer that says a retry will not help, and `failed` a fault a
 *  second try can outlive. */
export const removeShare = async (
    fetcher: typeof fetch,
    id: string,
): Promise<'done' | 'refused' | 'failed'> => {
    try {
        const response = await fetcher(shareUrl(id), { method: 'DELETE' });

        if (response.ok) return 'done';

        const body = asRecord(await response.json().catch(() => null));

        if (response.status === 404 && body?.code === 'not_found') return 'done';

        return body?.retryable === false ? 'refused' : 'failed';
    } catch {
        return 'failed';
    }
};

/** An earlier link of the conversation: how it was made, and the address and mode it has. */
export type EarlierLink = ShareMark & { address: string; mode?: ShareMode };

// The most links one read asks for (`GET /api/share`).
const MAX_LINKS = 100;

/** The links among `marks` that are in force and the caller's to remove, newest first, of the last
 *  MAX_LINKS made. Null when they cannot be read. */
export const earlierLinks = async (
    fetcher: typeof fetch,
    marks: readonly ShareMark[],
): Promise<EarlierLink[] | null> => {
    const recent = marks.toSorted((a, b) => b.at - a.at).slice(0, MAX_LINKS);

    if (!recent.length) return [];

    try {
        const query = new URLSearchParams(recent.map(({ shareId }) => ['id', shareId]));
        const response = await fetcher(`/api/share?${query}`);

        if (!response.ok) return null;

        const links = asRecord(await response.json())?.links;
        const own = new Map(
            (Array.isArray(links) ? links : []).map(asRecord).map((link) => [link?.id, link]),
        );

        return recent.flatMap((mark) => {
            const link = own.get(mark.shareId);
            // A conversation's share is always a snapshot.
            const mode = mark.kind ? link?.mode : 'snapshot';

            return link
                ? [
                      {
                          ...mark,
                          address: shareCodeOf(link.shareCode) ?? mark.shareId,
                          ...((mode === 'live' || mode === 'snapshot') && { mode }),
                      },
                  ]
                : [];
        });
    } catch {
        return null;
    }
};

export type ShareLinkDeps = {
    createShare: (
        kind: StudioShareKind,
        cardId: string | undefined,
        mode: ShareMode,
        idempotencyKey: string,
    ) => Promise<ShareMint>;
};

/** Makes the share of `slot` under its key in `keys`, so a retry repeats the
 *  key and the site makes one share. A key the API holds for another body is
 *  forgotten, and the next try starts with a new one. */
export const mintOnce = async (
    keys: ActionKeys,
    slot: string,
    mint: (idempotencyKey: string) => Promise<ShareMint>,
): Promise<ShareMint> => {
    const made = await mint(keys.of(slot));

    if ('refusal' in made && made.refusal.code === 'idempotency_key_reused') {
        keys.forget(slot);
    }

    return made;
};

// Where a refusal that withdraws no link leaves it.
const unmadeLink = (refusal: ShareRefusal): ShareLink => {
    switch (refusal.code) {
        case 'share_limit':
            return { status: 'limited' };
        case CARDS_REFUSED_CODE: {
            const { cards, dataWithdrawn } = refusal;

            return {
                status: 'refused',
                reason: 'cards',
                cards,
                ...(dataWithdrawn && { dataWithdrawn }),
            };
        }
        case 'payload_too_large':
            return { status: 'refused', reason: 'too_large' };
        case CANVAS_EMPTY_CODE:
            return { status: 'refused', reason: 'empty' };
        case DATA_WITHDRAWN_CODE:
            return { status: 'refused', reason: 'withdrawn' };
        case 'share_refused':
        case 'not_retryable':
            return { status: 'refused', reason: 'refused' };
        default:
            return { status: 'failed' };
    }
};

/** Makes one link and reports where it ends: `ready`, `withdrawn`,
 *  `limited`, `refused`, or `failed`. `keys` lasts for one opening of the
 *  dialog (`mintOnce`). */
export const openShareLink = async (
    { createShare, keys }: ShareLinkDeps & { keys: ActionKeys },
    request: { kind: StudioShareKind; cardId: string | undefined; mode: ShareMode },
    report: (link: ShareLink) => void,
): Promise<void> => {
    const { kind, cardId, mode } = request;
    const mint = await mintOnce(keys, shareLinkKey(kind, cardId, mode), (idempotencyKey) =>
        createShare(kind, cardId, mode, idempotencyKey),
    );

    if ('refusal' in mint) {
        const withdrawal = withdrawalOf(mint.refusal, 'cards' in mint ? mint.cards : []);

        report(withdrawal ? { status: 'withdrawn', withdrawal } : unmadeLink(mint.refusal));

        return;
    }

    const { id, shareCode } = mint;

    report({ status: 'ready', id, ...(shareCode && { shareCode }), mode });
};

// What a component page keeps of the canvas. A live page keeps its layout. A snapshot page is a
// plain column or a live page made a snapshot, which its id does not tell apart.
const PAGE_LAYOUT: Record<ShareMode, string> = {
    live: "The page keeps the canvas's layout, or one column on a narrow screen, in the Observatory's theme.",
    snapshot: "The page keeps the order of the cards, in the Observatory's theme.",
};
const LIVE_DATA =
    'Each data card shows the latest data whenever the link opens, and your titles, notes and text stay as written.';

/**
 * What the dialog says of a canvas link and of its embed code. `id` is the
 * link's share, which says what the link opens: a component page, whose id is
 * a component's, or a v1 share, which keeps the canvas's layout and theme. With
 * no link yet the text says nothing of either. `mode` is the link's mode, or
 * the one it is being made in.
 */
export const canvasLinkText = (
    id: string | undefined,
    mode: ShareMode,
): { link: string; embed: string } => {
    if (id !== undefined && COMPONENT_ID.test(id)) {
        return {
            link:
                mode === 'live'
                    ? `Shares the canvas without the conversation. Read-only. ${PAGE_LAYOUT.live} ${LIVE_DATA}`
                    : `Shares the cards of the canvas without the conversation. Read-only, with numbers that stay as they are. ${PAGE_LAYOUT.snapshot}`,
            embed: `Drops the read-only page into any site. ${PAGE_LAYOUT[mode]}`,
        };
    }

    if (id === undefined) {
        return {
            link:
                mode === 'live'
                    ? `Shares the canvas without the conversation. Read-only. ${LIVE_DATA}`
                    : 'Shares the canvas without the conversation. Read-only, frozen at this moment.',
            embed: 'Drops the read-only canvas into any page.',
        };
    }

    return {
        link:
            mode === 'live'
                ? `Shares the canvas without the conversation: every card, its layout and your theme. Read-only. ${LIVE_DATA}`
                : 'Shares the canvas as it looks right now — every card, its layout and your theme — without the conversation. Read-only, frozen at this moment.',
        embed: 'Drops the read-only canvas into any page. It follows the theme it was shared with.',
    };
};

/**
 * What the dialog tells a guest of a link. A component page (`id`, as in
 * `canvasLinkText`) stays up, and says that a chart is unavailable once its
 * data is no longer kept. A snapshot's data is that of the cards in `saved`,
 * so it starts to go on the first day their warnings give. A card with no day
 * may go sooner, and the sentence then speaks of some of the data. A live link moves to newer data,
 * whose day nobody knows yet. A v1 share holds its own copy of the figures.
 */
export const guestLinkText = (
    id: string | undefined,
    mode: ShareMode,
    saved: SavedConversation | null,
    kind: StudioShareKind,
    cardId: string | undefined,
): string => {
    const cannot =
        'Without an account, you cannot make a link a snapshot or remove it later. Sign in to manage your links.';

    if (id === undefined || !COMPONENT_ID.test(id)) return cannot;

    const cards =
        saved && mode === 'snapshot'
            ? pruneForShare(saved, kind, cardId).widgets.flatMap((widget) =>
                  widget.kind === 'text' ? [] : [warningsOf(widget.info?.warnings)],
              )
            : [];
    const day = keptUntil(cards.flat());

    if (!day) return `This link may stop showing its data later. ${cannot}`;

    return cards.every((warnings) => keptUntil(warnings))
        ? `This link shows all its data until ${day}. ${cannot}`
        : `Some of this link's data is kept only until ${day}. ${cannot}`;
};

const NAMES = new Intl.ListFormat('en-GB', { style: 'long', type: 'conjunction' });

const quoted = (cards: SharedCard[]): string =>
    NAMES.format(cards.map((card) => `"${card.title}"`));

/** The sentence that says why there is no live link. `single` is a share
 *  of one card, where the card needs no naming. */
export const withdrawalText = (withdrawal: Withdrawal, single: boolean): string => {
    switch (withdrawal.reason) {
        case 'page':
            return `A live link cannot keep everything shown here. ${limitsText(withdrawal.limits)} A snapshot keeps it all.`;
        case 'limit':
            return `A live link holds up to ${withdrawal.limit} data cards and this canvas has ${withdrawal.count}.`;
        case 'cards': {
            const { cards } = withdrawal;

            if (single) {
                return 'This card cannot show live data, so it has no live link.';
            }

            if (cards.length === 0) {
                return 'A card on this canvas cannot show live data, so the canvas has no live link.';
            }

            return `${quoted(cards)} cannot show live data, so this canvas has no live link.`;
        }
    }
};
