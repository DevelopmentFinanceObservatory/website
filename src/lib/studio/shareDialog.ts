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
 * The Studio share dialog's links (`ShareModal`): one per share kind, card, and mode, each made
 * once per opening. The site checks a live share's data cards before it makes the share. When they
 * cannot show live data, no share is made, and the refusal withdraws the link and names the cards.
 *
 * No React or path-alias dependency, so `node --test` imports it.
 */

export type SharedCard = { id: string; title: string };

/** `failed` is every fault a second try can outlive. A try under a new key outlives
 *  `idempotency_key_reused`. */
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

/** `shareCode` is what the share's address shows in place of the id. `servedAt` is the moment a
 *  snapshot's data dates from. */
export type ShareAnswer =
    { id: string; shareCode?: string; servedAt?: string } | { refusal: ShareRefusal };

export type ShareMint = (ShareAnswer & { cards: SharedCard[] }) | { refusal: ShareRefusal };

export type Withdrawal =
    | { reason: 'cards'; cards: SharedCard[] }
    | { reason: 'limit'; limit: number; count: number }
    | { reason: 'page'; limits: NamedLimit[] };

/**
 * One link of the dialog. A key with no entry is being made. `removed`: its owner took the link
 * down in this opening. `limited`: this network has made today's shares. `refused`: the share
 * cannot be made as it stands, so no second try is offered; `cards` names the cards dfo-apis
 * refuses, and its `withdrawn` is a refusal for withdrawn data that names none.
 */
export type ShareLink =
    | { status: 'ready'; id: string; shareCode?: string; mode: ShareMode }
    | { status: 'withdrawn'; withdrawal: Withdrawal }
    | { status: 'removed' }
    | { status: 'failed' }
    | { status: 'limited' }
    | { status: 'refused'; reason: 'too_large' | 'withdrawn' | 'empty' | 'refused' }
    | ({ status: 'refused'; reason: 'cards' } & CardsRefusal);

/** One mode's link must not show for the other mode, nor one card's for another. */
export const shareLinkKey = (
    kind: StudioShareKind,
    cardId: string | undefined,
    mode: ShareMode,
): string => `${kind}:${cardId ?? ''}:${mode}`;

/**
 * Without a data card (`offerLive` false), and for a conversation always, the link is a snapshot.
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

export const OWN_WORDS_TEXT =
    'Your titles and notes are shared as you wrote them and do not change with the data. Check them before you share.';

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

/** A share that is already gone is `done`, as after a try whose answer was lost. `refused` is an
 *  answer that says a retry will not help, and `failed` a fault a second try can outlive. */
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

export type EarlierLink = ShareMark & { address: string; mode?: ShareMode };

const MAX_LINKS = 100;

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

/** A retry repeats the key, so the site makes one share. A key the API has for another body is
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

const PAGE_LAYOUT: Record<ShareMode, string> = {
    live: "The page keeps the canvas's layout, or one column on a narrow screen, in the Observatory's theme.",
    snapshot: "The page keeps the order of the cards, in the Observatory's theme.",
};
const LIVE_DATA =
    'Each data card shows the latest data whenever the link opens, and your titles, notes and text stay as written.';

/**
 * `id` says whether the link opens a component page or a v1 share, which keeps the canvas's layout
 * and theme. With no link yet the text says nothing of either.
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
 * What the dialog tells a guest of a link. A component page stays up, and says that a chart is
 * unavailable once its data is no longer kept. A snapshot's data starts to go on the first day its
 * cards' warnings give; a card with no day may go sooner, and the sentence then speaks of some of
 * the data. A live link moves to newer data, whose day nobody knows yet. A v1 share has a copy of
 * the figures.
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
