import type { NextRequest } from 'next/server';
import { after } from 'next/server';

import { getComponentShare, orFileOfCode, slotDepsFor } from '@/lib/chat/shareStore';
import { citedShareOf } from '@/lib/library/citableAddress';
import { embedFallbackResponse } from '@/lib/studio/embedFallback';

type Context = { params: Promise<{ id: string }> };

export const dynamic = 'force-dynamic';

// The text that copied embed code has after the frame. Public, like the share.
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
