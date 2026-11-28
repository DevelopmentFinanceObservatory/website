import type { NextRequest } from 'next/server';
import { after } from 'next/server';

import { slotDepsFor } from '@/lib/chat/shareStore';
import { embedFallbackResponse } from '@/lib/studio/embedFallback';

type Context = { params: Promise<{ id: string }> };

export const dynamic = 'force-dynamic';

// GET /api/share/<id>/embed-fallback → { lines, links }, the text the Share
// dialog's embed code carries after the frame. Public, like the share. See
// src/lib/studio/embedFallback.
export const GET = async (request: NextRequest, { params }: Context) => {
    const { id } = await params;

    return embedFallbackResponse(
        {
            backend: slotDepsFor(request.headers).shares,
            waitUntil: after,
        },
        id,
    );
};
