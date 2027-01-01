import type { NextRequest } from 'next/server';

import { slotDepsFor } from '@/lib/chat/shareStore';
import { cachedSlotCheck } from '@/lib/share/cachedReads';
import { slotDataResponse } from '@/lib/studio/slotCards';

type Context = { params: Promise<{ id: string; cardId: string }> };

// The rows behind a share's card slot: on the frame the slot serves or, with all four pin values,
// on that card and frame. Public, so the share must show a card from the slot, and a pin must match
// that card.
export const GET = async (request: NextRequest, { params }: Context) => {
    const { id } = await params;

    return slotDataResponse(
        slotDepsFor(request.headers),
        id,
        request.nextUrl.searchParams,
        cachedSlotCheck(id),
    );
};
