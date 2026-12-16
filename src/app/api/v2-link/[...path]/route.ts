import type { NextRequest } from 'next/server';

import { forwardV2Link } from '@/lib/proxy/v2Link';

// A version's file link read for the browser, its redirect answered as
// `{ location }` (src/lib/proxy/v2Link).
export const GET = (req: NextRequest, { params }: { params: Promise<{ path: string[] }> }) =>
    params.then(({ path }) => forwardV2Link(req, path));
