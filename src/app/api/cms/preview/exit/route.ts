import { draftMode } from 'next/headers';

import { sitePath } from '@/lib/cms/draft';

// POST /api/cms/preview/exit → draft mode off, from the preview bar's form,
// and back to the page the form was on (its Referer), or to the home page.
// The proxy matcher skips /api.
export const dynamic = 'force-dynamic';

export const POST = async (request: Request): Promise<Response> => {
    (await draftMode()).disable();

    return new Response(null, {
        status: 303,
        headers: { Location: sitePath(request.headers.get('referer')) },
    });
};
