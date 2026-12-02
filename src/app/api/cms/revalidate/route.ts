import { revalidateTag } from 'next/cache';

import { CMS_TAG } from '@/lib/cms/loader';
import { handleRevalidate } from '@/lib/cms/webhook';

// POST /api/cms/revalidate: Sanity's webhook calls it when a document is
// published, and the site's copy is read again on the next request
// (handleRevalidate in src/lib/cms/webhook.ts). The call carries Sanity's
// signature over its body, made with SANITY_WEBHOOK_SECRET.
//
// The call reaches one server instance and expires that instance's cache.
// The others read the copy again within the loader's revalidation period.

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const POST = (request: Request): Promise<Response> =>
    handleRevalidate(request, {
        secret: process.env.SANITY_WEBHOOK_SECRET?.trim() || undefined,
        now: Date.now,
        expire: () => revalidateTag(CMS_TAG, { expire: 0 }),
    });
