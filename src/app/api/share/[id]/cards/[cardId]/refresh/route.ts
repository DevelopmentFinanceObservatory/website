import type { NextRequest } from 'next/server';

import { slotDepsFor } from '@/lib/chat/shareStore';
import { cachedSlotCheck } from '@/lib/share/cachedReads';
import { PIN_POLICY_PARAM, pinPolicyOfQuery } from '@/lib/studio/liveCards';
import { slotOfQuery, slotPinOfQuery, slotRefreshResponse } from '@/lib/studio/slotCards';

type Context = { params: Promise<{ id: string; cardId: string }> };

// GET /api/share/<id>/cards/<cardId>/refresh?slot=<n>[&component_id=&revision=&spec_id=
// &content_version=[&fallback=live|none]]
// A pin names the card and frame the page rendered. Without `fallback` a pinned read fails
// (backend_invalid) when the slot serves another. With it the read names the pin to dfo-apis, and
// when that fails, `live` draws the slot's live card and `none` answers the failure, which the card
// shows as moved on.
// Public, like the link itself: the flag gives no more than a read without the pin does. dfo-apis'
// ETag and the browser's If-None-Match pass through. POST answers the same, for pages that send it.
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
