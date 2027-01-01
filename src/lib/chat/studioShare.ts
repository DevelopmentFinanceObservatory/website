import 'server-only';

import { isDeepStrictEqual } from 'node:util';

import { savedCanvasWidgetsOf } from './canvas';
import type { Widget } from './widgets';
import { type SharesError } from './apisShares';
import type { SavedConversation } from './history';
import { CANVAS_EMPTY_CODE, isEmptyCanvasShare, pruneForShare } from './sharePrune';
import { sharesRefusal } from './shareRefusal';
import { studioShareBody, type StudioShareBody } from './sharePayload';
import type { StudioShareRequest } from './shareMode';

import { resolveCardView, spawnSpan } from '@/components/organisms/Studio/canvas/layout';
import { rowsFromOrder, rowsFromRects } from '@/components/organisms/Studio/canvas/rows';
import { readBoundedText } from '@/lib/proxy/boundedBody';
import { asRecord } from '@/lib/asRecord';
import { PAGE_LIMITS_CODE, type PageLimit } from '@/lib/components/pageLimits';
import { COMPONENT_ID } from '@/lib/components/paths';
import {
    CARDS_REFUSED_CODE,
    DATA_WITHDRAWN_CODE,
    dataWithdrawnText,
    type NamedRefusal,
    type RefusedCard,
} from '@/lib/components/refusedCards';
import {
    COMPONENT_PAGE_OVERRIDES,
    componentPageDraft,
    CardsRefusedError,
    nativeCards,
    PageLimitsError,
} from '@/lib/components/sharePages';
import { problem, requestInvalidProblem } from '@/lib/proxy/problem';
import { VERSION_WITHDRAWN } from '@/lib/search/withdrawn';
import { liveCardsRefusal, type SlotDeps } from '@/lib/studio/slotCards';
import { TABLE_ROWS_COLLAPSED } from '@/lib/studio/tableFit';
import { widgetTitle } from '@/lib/studio/widgetTitle';

/**
 * `POST /api/share` and the Library's publish both go through these steps, so a Library artifact's
 * share is made exactly as a share link is.
 */

export const MAX_SHARE_BODY = 10_000_000;

export const readShareJson = async (body: ReadableStream<Uint8Array> | null): Promise<unknown> => {
    const text = await readBoundedText(body, MAX_SHARE_BODY).catch(() => '');

    if (text === null) {
        return problem({
            status: 413,
            code: 'payload_too_large',
            detail: `The request body is over ${MAX_SHARE_BODY} bytes.`,
            retryable: false,
        });
    }

    try {
        return JSON.parse(text);
    } catch {
        return null;
    }
};

const cardTitles = (saved: SavedConversation): ((id: string) => string) => {
    const titles = new Map(
        [...saved.widgets, ...(saved.textCards ?? [])].map((widget) => [
            String(widget.id),
            saved.titles?.[widget.id] ?? widgetTitle(widget as Widget),
        ]),
    );

    return (id) => titles.get(id) || 'Untitled';
};

/** `dataWithdrawn` says that the share names withdrawn data outside `cards` too. */
const cardsRefusedProblem = (
    { saved, kind, cardId }: StudioShareRequest,
    cards: RefusedCard[],
    dataWithdrawn = false,
): Response => {
    const titleOf = cardTitles(pruneForShare(saved, kind, cardId));
    const shown = new Set(savedCanvasWidgetsOf(saved).map(({ id }) => String(id)));
    const named = ({ cause, id }: RefusedCard): RefusedCard & NamedRefusal => ({
        cause: cause === 'changed' && saved.localIds?.includes(id) ? 'copy_changed' : cause,
        id,
        title: titleOf(id),
        ...(kind === 'conversation' && !shown.has(id) && { offCanvas: true }),
    });

    return problem({
        status: 422,
        code: CARDS_REFUSED_CODE,
        detail: 'Some of the cards cannot be shared.',
        retryable: false,
        extra: { cards: cards.map(named), ...(dataWithdrawn && { dataWithdrawn }) },
    });
};

const pageLimitsProblem = (saved: SavedConversation, limits: PageLimit[]): Response => {
    const titleOf = cardTitles(saved);

    return problem({
        status: 400,
        code: PAGE_LIMITS_CODE,
        detail: 'A component page cannot hold every part of this canvas.',
        retryable: false,
        extra: {
            limits: limits.map((limit) =>
                'id' in limit
                    ? {
                          cause: limit.cause,
                          id: limit.id,
                          title: titleOf(limit.id),
                      }
                    : limit,
            ),
        },
    });
};

/** apisShares reads `frame_unavailable` with cause `revoked` as VERSION_WITHDRAWN. */
export const studioShareRefusal = (request: StudioShareRequest, error: SharesError): Response => {
    if (error instanceof PageLimitsError) {
        return pageLimitsProblem(
            pruneForShare(request.saved, request.kind, request.cardId),
            error.limits,
        );
    }

    if (error instanceof CardsRefusedError) return cardsRefusedProblem(request, error.cards);

    if (error.code !== VERSION_WITHDRAWN) {
        return sharesRefusal(error);
    }

    return error.cardIds
        ? cardsRefusedProblem(
              request,
              error.cardIds.map((id) => ({ cause: 'unavailable', id })),
              error.beyondCards,
          )
        : problem({
              status: 422,
              code: DATA_WITHDRAWN_CODE,
              detail: dataWithdrawnText(request.kind === 'conversation'),
              retryable: false,
          });
};

// The board sizes cards absent from `mine` itself. A `tidied` card may keep the height or rows its
// owner chose. Every size of a canvas with no record counts as its owner's.
const isOwnersSize = (mine: unknown, id: string): boolean => {
    const marks = asRecord(mine);

    return !marks || marks[id] === 'sized' || marks[id] === 'tidied';
};

// A component page with no layout is one plain column. A card with no saved place may land beside
// another.
const inDefaultColumn = (saved: SavedConversation): boolean => {
    const cards = savedCanvasWidgetsOf(saved);
    const ids = cards.map(({ id }) => id);
    const layout: SavedConversation['layout'] = saved.layout ?? {};
    const { rows } = Array.isArray(saved.order)
        ? rowsFromOrder(ids, saved.order, Object.fromEntries(ids.map((id) => [id, { w: 1, h: 1 }])))
        : rowsFromRects(
              cards.map(({ id }) => ({ id, small: false })),
              layout,
          );
    const defaultWidth = (card: Widget): number =>
        spawnSpan(card, resolveCardView(card, saved.views?.[card.id])).w;

    return (
        (ids.length < 2 ||
            isDeepStrictEqual(
                rows.flatMap((row) => (row.length > 1 ? [] : row.flat())).toSorted(),
                ids.toSorted(),
            )) &&
        cards.every((card) => {
            const { id } = card;
            const width = layout[id]?.w;
            const plain = () =>
                !(saved.pitches?.[id] || saved.ratios?.[id] || saved.pads?.[id]) &&
                (saved.shownRows?.[id] ?? TABLE_ROWS_COLLAPSED) === TABLE_ROWS_COLLAPSED &&
                (width === undefined || width === defaultWidth(card));

            return !isOwnersSize(saved.mine, id) || plain();
        })
    );
};

/**
 * A live share is checked before it is made, so none is left behind when its cards fail.
 *
 * A share of v2 components is made as a component page. When a page cannot have a part of it, a
 * live share is refused with `share_page_limits`, and a snapshot is made with every card stored in
 * its payload. A snapshot of cards side by side or of a size their owner gave them, or of v1 and v2
 * cards, is stored that way too. `stored: false` refuses these, for a caller that needs a slot for
 * each card. The stored form of a card is a canvas of one card, since a card share takes a slot.
 */
export const buildStudioShare = async (
    deps: SlotDeps,
    request: StudioShareRequest,
    { stored: storable = true }: { stored?: boolean } = {},
): Promise<StudioShareBody | Response> => {
    if (isEmptyCanvasShare(request.saved, request.kind)) {
        return problem({
            status: 400,
            code: CANVAS_EMPTY_CODE,
            detail: 'The canvas has no cards to share.',
            retryable: false,
        });
    }

    const share = studioShareBody(request);

    if ('unslotted' in share) {
        return problem({
            status: 400,
            code: 'live_cards_blocked',
            detail: 'Some data cards cannot show live data, so the share cannot be live.',
            retryable: false,
            extra: { cards: share.unslotted.map((id) => ({ id, reason: 'missing_ref' })) },
        });
    }

    // A card saved before cards kept their revision has nothing dfo-apis can draw.
    if (share.kind === 'card' && share.cards.length === 0) {
        return requestInvalidProblem('This card has no saved revision, so it cannot be shared.');
    }

    const hasNative = share.cards.some(({ component_id: id }) => COMPONENT_ID.test(id));
    const native = nativeCards(share.cards);

    if (hasNative && (share.kind === 'conversation' || !native)) {
        if (share.latest || share.kind === 'card') {
            return requestInvalidProblem('This share needs components from the same API.');
        }

        if (!storable) {
            return requestInvalidProblem(
                nativeCards(share.cards)
                    ? 'These cards cannot be published at the moment.'
                    : 'These cards cannot be published together. Publish one card at a time.',
            );
        }

        const stored = studioShareBody({ ...request, maxSlots: 0 });

        if (!('unslotted' in stored)) return stored;
    }

    if (native && share.kind !== 'conversation') {
        const saved = pruneForShare(request.saved, request.kind, request.cardId);
        const canvas = savedCanvasWidgetsOf(saved);
        const ids = new Set(canvas.map(({ id }) => id));
        // Studio draws a chart of one point as bars, so a line picked for one is not its view.
        const onePoint = new Set(
            canvas.flatMap((card) =>
                card.kind === 'chart' && card.categories?.length === 1 ? [card.id] : [],
            ),
        );
        const shown = (values: unknown) =>
            Array.isArray(values)
                ? values.filter((raw) => {
                      const id = asRecord(raw)?.id;
                      return typeof id === 'string' && ids.has(id);
                  })
                : [];
        const payload = {
            ...share.payload,
            ...Object.fromEntries(
                COMPONENT_PAGE_OVERRIDES.map((key) => [
                    key,
                    Object.fromEntries(
                        Object.entries(asRecord(share.payload[key]) ?? {}).filter(
                            ([id, value]) =>
                                ids.has(id) &&
                                !(key === 'views' && value === 'chart-line' && onePoint.has(id)),
                        ),
                    ),
                ]),
            ),
            widgets: shown(share.payload.widgets),
            textCards: shown(share.payload.textCards),
        };
        const draft = { ...share, payload };
        const page = componentPageDraft(draft);

        if (!page) {
            return requestInvalidProblem('The cards of this share do not match its canvas.');
        }

        const keepsWhole = !share.latest && storable;

        if (!('limits' in page)) {
            if (!keepsWhole) return draft;
            if (inDefaultColumn(saved))
                return { ...draft, payload: { ...payload, layout: undefined } };
        }

        const stored = keepsWhole ? studioShareBody({ ...request, maxSlots: 0 }) : null;

        if (stored && !('unslotted' in stored)) return { ...stored, kind: 'canvas' };

        return 'limits' in page ? pageLimitsProblem(saved, page.limits) : draft;
    }

    const refusal = share.latest && !native ? await liveCardsRefusal(deps, share) : null;

    return refusal ?? share;
};
