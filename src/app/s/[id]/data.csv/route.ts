import type { NextRequest } from 'next/server';

import { slotDepsFor } from '@/lib/chat/shareStore';
import { shareCsvResponse } from '@/lib/studio/shareData';

type Context = { params: Promise<{ id: string }> };

export const dynamic = 'force-dynamic';

// GET /s/<id>/data.csv?slot=<n>[&component_id=&revision=&spec_id=&content_version=]
// (text/csv). The data file of the card in slot n of a share, on the card and
// frame the page's data section links to, or on the frame the slot serves
// without them. robots.txt leaves the route open while it closes /api/, and
// next.config.ts sends noindex on it as on every /s route. See
// src/lib/studio/shareData.
export const GET = async (request: NextRequest, { params }: Context) => {
    const { id } = await params;

    return shareCsvResponse(slotDepsFor(request.headers), id, request);
};
