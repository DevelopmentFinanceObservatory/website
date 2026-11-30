import type { NextRequest } from 'next/server';

import { slotDepsFor } from '@/lib/chat/shareStore';
import { cachedSlotCheck } from '@/lib/share/cachedReads';
import { slotDataResponse } from '@/lib/studio/slotCards';

type Context = { params: Promise<{ id: string; cardId: string }> };

// GET /api/share/<id>/cards/<cardId>/data?slot=<n>&format=&bundle=
//     [&component_id=&revision=&spec_id=&content_version=][&name=] → a file
// The rows behind the card slot n of a share draws, streamed from dfo-apis as
// they arrive: on the frame the slot serves now, or, with all four pin
// values, on that card and frame. The slot must be one the share shows a
// card from, and a pin must match that card, checked through the share's
// cached cards and card loads (`cachedSlotCheck` in
// src/lib/share/cachedReads). Public, like the link itself; 404 without a
// slot or for a slot the share does not show. See `slotDataResponse` in
// src/lib/studio/slotCards.
export const GET = async (request: NextRequest, { params }: Context) => {
    const { id } = await params;

    return slotDataResponse(
        slotDepsFor(request.headers),
        id,
        request.nextUrl.searchParams,
        cachedSlotCheck(id),
    );
};
