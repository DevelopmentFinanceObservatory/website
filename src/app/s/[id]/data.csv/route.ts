import type { NextRequest } from 'next/server';

import { SHARE_ID } from '@/lib/chat/apisShares';
import { searchV2Enabled } from '@/lib/search/searchV2Setting';
import { sharesBackendFor, slotDepsFor } from '@/lib/chat/shareStore';
import { COMPONENT_ID } from '@/lib/components/paths';
import { componentShareCsv } from '@/lib/components/shareCsv';
import { citableAddressOf } from '@/lib/library/citableAddress';
import { shareCsvAlias } from '@/lib/studio/shareData';

type Context = { params: Promise<{ id: string }> };

export const dynamic = 'force-dynamic';

// GET /s/<id>/data.csv?slot=<n>[&component_id=&revision=&spec_id=&content_version=]
// On a native page slot alone names the drawing the slot shows, live or frozen.
// Native snapshot links include the exact page and drawing references.
// The v1 data file of the card in slot n of a share, on the card and
// frame the page's data section links to, or on the frame the slot serves
// without them. `shareCsvAlias` (src/lib/studio/shareData) is an alias over
// the share's data route (`slotDataResponse`). robots.txt leaves the route open while it closes
// /api/, and next.config.ts sends noindex on it as on every /s route. Its
// `Link: rel="cite-as"` header names the share's one citable address
// (`citableAddressOf`), the address its card citations name, looked up while
// the file is read.
export const GET = async (request: NextRequest, { params }: Context) => {
    const { id } = await params;

    const query = request.nextUrl.searchParams;
    const component = COMPONENT_ID.test(id);
    const historical = searchV2Enabled() && SHARE_ID.test(id);

    if ((component || historical) && [...query.keys()].every((key) => key === 'part')) {
        const download = new URLSearchParams(query);
        download.set('file', 'csv');
        return new Response(null, {
            status: 307,
            headers: {
                Location: `/s/${id}/download?${download}`,
                'Cache-Control': 'no-store',
            },
        });
    }

    if (component) {
        return componentShareCsv(
            { ...sharesBackendFor(request.headers), signal: request.signal },
            id,
            request.nextUrl.searchParams,
            () => citableAddressOf(id),
        );
    }

    return shareCsvAlias(slotDepsFor(request.headers), id, request, () => citableAddressOf(id));
};
