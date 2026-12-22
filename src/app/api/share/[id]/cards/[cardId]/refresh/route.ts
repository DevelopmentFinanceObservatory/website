import type { NextRequest } from 'next/server';

import { slotDepsFor } from '@/lib/chat/shareStore';
import { cachedSlotCheck } from '@/lib/share/cachedReads';
import { PIN_POLICY_PARAM, pinPolicyOfQuery } from '@/lib/studio/liveCards';
import { slotOfQuery, slotPinOfQuery, slotRefreshResponse } from '@/lib/studio/slotCards';

type Context = { params: Promise<{ id: string; cardId: string }> };

// GET /api/share/<id>/cards/<cardId>/refresh?slot=<n>[&component_id=&revision=&spec_id=&content_version=[&fallback=live|none]]
//   → { status, card?, frame?, freshness?, code?, cause?, retryable? }
// One data card of a live canvas or card share, drawn on the frame slot n
// of the share in dfo-apis serves now, or, with a pin, the card and frame
// the page rendered into the URL, with the frame it was drawn on. Without
// `fallback`, as a snapshot page pins its undrawn cards, the route reads the
// slot once, names no pin to dfo-apis, and answers backend_invalid when the
// slot serves another card or frame. An embed pins a live card to the frame
// the Library's artifact page served, and the read names the pin. When it
// fails or serves another card or frame, `fallback=live` reads the slot
// unpinned and draws the live card, and `fallback=none` answers the failure,
// which the card shows as moved on. The flag gives no more than a read
// without the pin does.
// Public, like the link itself. The share page names each card's slot, so
// the route reads that slot alone, once the share's cached cards show it
// (`cachedSlotCheck` in src/lib/share/cachedReads); without a slot, for a
// slot the share does not show, or with a pin of fewer than all four values,
// it answers 404. dfo-apis' ETag goes back with it and
// the browser's If-None-Match goes on to dfo-apis, so an unchanged card
// answers 304. POST answers the same, for pages that send it. See
// src/lib/studio/slotCards.
export const GET = async (request: NextRequest, { params }: Context) => {
    const { id } = await params;
    const query = request.nextUrl.searchParams;
    const named = slotPinOfQuery(query);

    return slotRefreshResponse(
        slotDepsFor(request.headers),
        id,
        named ? slotOfQuery(query.get('slot')) : null,
        cachedSlotCheck(id),
        request.headers.get('if-none-match'),
        named?.pin ?? null,
        { pinPolicy: pinPolicyOfQuery(query.get(PIN_POLICY_PARAM)) },
    );
};

export const POST = GET;
