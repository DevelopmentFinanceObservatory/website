import type { NextRequest } from 'next/server';

import { slotDepsFor } from '@/lib/chat/shareStore';
import { citableAddressOf } from '@/lib/library/citableAddress';
import { shareCsvAlias } from '@/lib/studio/shareData';

type Context = { params: Promise<{ id: string }> };

export const dynamic = 'force-dynamic';

// GET /s/<id>/data.csv?slot=<n>[&component_id=&revision=&spec_id=&content_version=]
// (text/csv). The data file of the card in slot n of a share, on the card and
// frame the page's data section links to, or on the frame the slot serves
// without them. `shareCsvAlias` (src/lib/studio/shareData) is an alias over
// the share's data route (`slotDataResponse`). robots.txt leaves the route open while it closes
// /api/, and next.config.ts sends noindex on it as on every /s route. Its
// `Link: rel="cite-as"` header names the share's one citable address
// (`citableAddressOf`), the address its card citations name, read only once a
// file is about to be served.
export const GET = async (request: NextRequest, { params }: Context) => {
    const { id } = await params;

    return shareCsvAlias(slotDepsFor(request.headers), id, request, () => citableAddressOf(id));
};
