import type { NextRequest } from 'next/server';

import { orFileOfCode, sharesBackendFor, slotDepsFor } from '@/lib/chat/shareStore';
import { COMPONENT_ID } from '@/lib/components/paths';
import { componentShareCsv } from '@/lib/components/shareCsv';
import { citableAddressOf } from '@/lib/library/citableAddress';
import { publicCsv } from '@/lib/share/publicCsv';
import { shareCsvAlias } from '@/lib/studio/shareData';

type Context = { params: Promise<{ id: string }> };

export const dynamic = 'force-dynamic';

// GET /s/<id>/data.csv?slot=<n>[&component_id=&revision=&spec_id=&content_version=]
// On a native page `slot` alone names the drawing the slot shows, live or frozen. robots.txt leaves
// the route open while it closes /api/.
export const GET = async (request: NextRequest, { params }: Context) =>
    publicCsv(await shareCsv(request, (await params).id));

const shareCsv = async (request: NextRequest, id: string): Promise<Response> => {
    if (COMPONENT_ID.test(id)) {
        return componentShareCsv(
            { ...sharesBackendFor(request.headers), signal: request.signal },
            id,
            request.nextUrl.searchParams,
            ({ shareCode }) => citableAddressOf(id, shareCode ?? id),
        );
    }

    return orFileOfCode(
        request,
        id,
        await shareCsvAlias(slotDepsFor(request.headers), id, request, () => citableAddressOf(id)),
    );
};
