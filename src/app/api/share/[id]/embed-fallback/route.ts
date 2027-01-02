import type { NextRequest } from 'next/server';
import { after } from 'next/server';

import { getComponentShare, orFileOfCode, slotDepsFor } from '@/lib/chat/shareStore';
import { citedShareOf } from '@/lib/library/citableAddress';
import { embedFallbackResponse } from '@/lib/studio/embedFallback';

type Context = { params: Promise<{ id: string }> };

export const dynamic = 'force-dynamic';

// GET /api/share/<id>/embed-fallback → { lines, links, complete }, the text
// the embed code of the Studio Share dialog and of a Library artifact's Embed
// carries after the frame. Public, like the share. See
// src/lib/studio/embedFallback.
export const GET = async (request: NextRequest, { params }: Context) => {
    const { id } = await params;

    const answer = await embedFallbackResponse(
        {
            ...slotDepsFor(request.headers),
            component: getComponentShare,
            cited: citedShareOf,
            waitUntil: after,
        },
        id,
    );

    return orFileOfCode(request, id, answer);
};
