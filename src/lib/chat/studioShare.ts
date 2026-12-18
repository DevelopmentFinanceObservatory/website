import 'server-only';

import { savedCanvasWidgetsOf } from './canvas';
import { pruneForShare } from './sharePrune';
import { studioShareBody, type StudioShareBody } from './sharePayload';
import type { StudioShareRequest } from './shareMode';

import { readBoundedText } from '@/lib/proxy/boundedBody';
import { asRecord } from '@/lib/asRecord';
import { COMPONENT_ID } from '@/lib/components/paths';
import {
    COMPONENT_PAGE_OVERRIDES,
    componentPageDraft,
    componentShareWritesEnabled,
    nativeCards,
} from '@/lib/components/sharePages';
import { problem, requestInvalidProblem } from '@/lib/proxy/problem';
import { liveCardsRefusal, type SlotDeps } from '@/lib/studio/slotCards';

/**
 * The steps every route that makes a Studio share runs before it creates
 * one: `POST /api/share` and the Library's publish (src/lib/library/admin.ts).
 * Both read the same body and send dfo-apis the same share, so a Library
 * artifact's share is made exactly as a share link is.
 */

/** The largest share request read, in bytes. A larger one gets 413. */
export const MAX_SHARE_BODY = 10_000_000;

/** A share request's JSON body, null when it is not JSON, or the 413
 *  problem document for a body over `MAX_SHARE_BODY`. */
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

/**
 * The create body for the Studio share `request` asks for, or the 400
 * problem document that refuses it. A live share is checked before it is
 * made (`liveCardsRefusal`), so none is left behind when its cards fail:
 * `live_cards_blocked` names a data card it shows that names no component
 * revision, or one that cannot follow newer data, and `live_too_many_cards`
 * gives the cap. A card share whose card has no saved revision is
 * `request_invalid`. `deps` reads the live cards (`slotDepsFor`).
 */
export const buildStudioShare = async (
    deps: SlotDeps,
    request: StudioShareRequest,
): Promise<StudioShareBody | Response> => {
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

    // A card saved before cards kept their revision has nothing dfo-apis
    // can draw, and a card share takes at least one card.
    if (share.kind === 'card' && share.cards.length === 0) {
        return requestInvalidProblem('This card has no saved revision, so it cannot be shared.');
    }

    const hasNative = share.cards.some(({ component_id: id }) => COMPONENT_ID.test(id));
    const native = componentShareWritesEnabled() && nativeCards(share.cards);

    if (hasNative && (share.kind === 'conversation' || !native)) {
        if (share.latest || share.kind === 'card') {
            return requestInvalidProblem('This share needs components from the same API.');
        }

        const stored = studioShareBody({ ...request, maxSlots: 0 });

        if (!('unslotted' in stored)) return stored;
    }

    if (native && share.kind !== 'conversation') {
        const saved = pruneForShare(request.saved, request.kind, request.cardId);
        const ids = new Set(savedCanvasWidgetsOf(saved).map(({ id }) => id));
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
                        Object.entries(asRecord(share.payload[key]) ?? {}).filter(([id]) =>
                            ids.has(id),
                        ),
                    ),
                ]),
            ),
            widgets: shown(share.payload.widgets),
            textCards: shown(share.payload.textCards),
        };
        const draft = { ...share, payload };

        return componentPageDraft(draft)
            ? draft
            : requestInvalidProblem(
                  'This component share cannot preserve every displayed card or its presentation.',
              );
    }

    const refusal = share.latest && !native ? await liveCardsRefusal(deps, share) : null;

    return refusal ?? share;
};
