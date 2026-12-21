import { draftClient } from '@/lib/cms/draft';
import { createPreviewHandler } from '@/lib/cms/preview';
import { cmsConfig } from '@/lib/cms/setting';
import { limiterBucket, limiterKeyFor, trustedHops } from '@/lib/proxy/caller';
import { hitKey } from '@/lib/proxy/rateLimit';

// GET /api/cms/preview → draft mode for the Studio's Presentation tool
// (src/lib/cms/preview.ts). An address gets PREVIEW_LIMIT checks per rate
// limit window, a counter of its own beside the address's /api count. The
// proxy matcher skips /api.
export const dynamic = 'force-dynamic';

const PREVIEW_LIMIT = 30;

// The client address, as the platform proxy reads it (clientIp in src/lib/proxy/forward).
const addressOf = limiterKeyFor(trustedHops(process.env));

export const GET = createPreviewHandler({
    client: () => draftClient(cmsConfig()),
    hit: (request) =>
        hitKey(
            'api',
            `cms-preview:${limiterBucket(addressOf(request.headers.get('x-forwarded-for')))}`,
            PREVIEW_LIMIT,
        ),
});
