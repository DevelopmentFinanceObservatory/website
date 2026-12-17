import type { NextRequest } from 'next/server';

import { forward } from '@/lib/proxy/forward';
import { CONDITIONAL_CORS_HEADERS, PUBLIC_GRAPH_PATHS } from '@/lib/proxy/headers';
import { dotSegmentProblem } from '@/lib/proxy/problem';
import { forwardablePath } from '@/lib/proxy/surfaces';
import { legacyApi } from '@/lib/proxy/sunset';
import { searchApiBase } from '@/lib/searchApi';

// The Graph API (node, documentation, sources, resolve, capabilities),
// mirrored 1:1 under the site's domain (see src/lib/proxy/forward). A read
// can be conditional (If-None-Match, a 304 with its ETag) and cross-origin,
// with dfo-apis answering the CORS preflight (CONDITIONAL_CORS_HEADERS). A
// GET or HEAD of a public path (PUBLIC_GRAPH_PATHS) is a public read, so the
// proxy's own 429 or 502 to it carries CORS too.
const proxy = (req: NextRequest, { params }: { params: Promise<{ path: string[] }> }) =>
    params.then(({ path }) => {
        const rest = forwardablePath(path);

        if (rest === undefined) {
            return dotSegmentProblem();
        }

        return forward(req, {
            surface: 'api',
            target: `${searchApiBase()}/api/graph${rest}${req.nextUrl.search}`,
            pass: CONDITIONAL_CORS_HEADERS,
            publicRead:
                (req.method === 'GET' || req.method === 'HEAD') && PUBLIC_GRAPH_PATHS.has(rest),
            unreachable: 'The Graph API is unreachable.',
        });
    });

const legacy = legacyApi(proxy);

export const GET = legacy;
export const POST = legacy;
export const OPTIONS = legacy;
