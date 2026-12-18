import { NextRequest } from 'next/server';

import { forward } from '@/lib/proxy/forward';
import { legacyApi } from '@/lib/proxy/sunset';
import { searchApiBase } from '@/lib/searchApi';

// The Datasets API's mint door (POST /api/datasets: a downloadable dataset,
// answered with a manifest of signed URLs), mirrored under the site's
// domain — see src/lib/proxy/forward. The document routes are [...path].
const proxy = (req: NextRequest) =>
    forward(req, {
        surface: 'api',
        target: `${searchApiBase()}/api/datasets${req.nextUrl.search}`,
        unreachable: 'The Datasets API is unreachable.',
    });

const legacy = legacyApi(proxy);

export const GET = legacy;
export const POST = legacy;
export const OPTIONS = legacy;
