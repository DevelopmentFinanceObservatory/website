import { draftMode } from 'next/headers';

import { createImageHandler } from '@/lib/cms/imageRoute';
import { isHeldImage } from '@/lib/cms/loader';
import { cmsConfig } from '@/lib/cms/setting';

// GET /cms-images/<file> → an image of the site's copy from Sanity's CDN
// (src/lib/cms/imageRoute.ts).
const serve = createImageHandler({
    sanity: () => cmsConfig(),
    held: isHeldImage,
    previewing: async () => (await draftMode()).isEnabled,
});

export const GET = async (request: Request, { params }: { params: Promise<{ file: string }> }) =>
    serve(request, (await params).file);
