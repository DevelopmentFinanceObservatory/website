import type { NextRequest } from 'next/server';

import { slotDepsFor } from '@/lib/chat/shareStore';
import { LIVE_FALLBACK_PARAM, LIVE_FALLBACK_VALUE } from '@/lib/studio/liveCards';
import { slotOfQuery, slotPinOfQuery, slotRefreshResponse } from '@/lib/studio/slotCards';

type Context = { params: Promise<{ id: string; cardId: string }> };

// GET /api/share/<id>/cards/<cardId>/refresh?slot=<n>[&component_id=&revision=&spec_id=&content_version=[&fallback=live]]
//   → { status, card?, code?, retryable? }
// One data card of a live canvas or card share, drawn on the frame slot n
// of the share in dfo-apis serves now, or, with a pin, the card and frame
// the page rendered into the URL, which the slot's answer must match. A
// slot whose answer is another frame is read again naming the pin. A
// snapshot page pins its undrawn cards, and a pin dfo-apis refuses is the
// card's error. The Library's artifact page pins each live card to the
// frame it served, with `fallback=live`, so a pin dfo-apis refuses draws
// the slot's current card. The flag gives no more than a read without the
// pin does.
// Public, like the link itself. The share page names each card's slot, so
// the route reads that slot alone; without a slot, or with a pin of fewer
// than all four values, it answers 404. dfo-apis' ETag goes back with it and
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
        request.headers.get('if-none-match'),
        named?.pin ?? null,
        { liveFallback: query.get(LIVE_FALLBACK_PARAM) === LIVE_FALLBACK_VALUE },
    );
};

export const POST = GET;
