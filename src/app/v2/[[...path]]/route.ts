import type { NextRequest } from 'next/server';

import { forwardV2 } from '@/lib/proxy/v2';

// dfo-apis's /v2 routes under the site's own /v2/*, while V2_VERSIONS_ENABLED
// is on (src/lib/proxy/v2).
const proxy = (req: NextRequest, { params }: { params: Promise<{ path?: string[] }> }) =>
    params.then(({ path }) => forwardV2(req, path ?? []));

export const GET = proxy;
export const HEAD = proxy;
export const POST = proxy;
export const PUT = proxy;
export const PATCH = proxy;
export const DELETE = proxy;
export const OPTIONS = proxy;
