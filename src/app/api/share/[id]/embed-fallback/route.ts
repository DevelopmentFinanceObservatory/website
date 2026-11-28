import type { NextRequest } from 'next/server';
import { after } from 'next/server';

import { slotDepsFor } from '@/lib/chat/shareStore';
import { libraryEnabled } from '@/lib/library/enabled';
import { librarySlugOfShare } from '@/lib/library/store';
import { embedFallbackResponse } from '@/lib/studio/embedFallback';

type Context = { params: Promise<{ id: string }> };

export const dynamic = 'force-dynamic';

// GET /api/share/<id>/embed-fallback → { lines, links }, the text the Share
// dialog's embed code carries after the frame. Public, like the share. The
// data link names the Library page only while LIBRARY_ENABLED is on. See
// src/lib/studio/embedFallback.
export const GET = async (request: NextRequest, { params }: Context) => {
    const { id } = await params;

    return embedFallbackResponse(
        {
            backend: slotDepsFor(request.headers).shares,
            librarySlug: async (shareId) => (libraryEnabled() ? librarySlugOfShare(shareId) : null),
            waitUntil: after,
        },
        id,
    );
};
