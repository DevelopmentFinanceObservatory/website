import { NextRequest } from 'next/server';

import { forward } from '@/lib/proxy/forward';
import { PRESENTATION_HEADERS } from '@/lib/proxy/headers';
import { dotSegmentProblem } from '@/lib/proxy/problem';
import { forwardablePath } from '@/lib/proxy/surfaces';
import { legacyApi } from '@/lib/proxy/sunset';
import { searchApiBase } from '@/lib/searchApi';

// The Presentation API's cards (create, revise, read, and a revision's data),
// mirrored 1:1 under the site's domain (see src/lib/proxy/forward). The write
// token a card was made with goes upstream (PRESENTATION_HEADERS).
const proxy = (req: NextRequest, { params }: { params: Promise<{ path?: string[] }> }) =>
    params.then(({ path = [] }) => {
        const rest = forwardablePath(path);

        if (rest === undefined) {
            return dotSegmentProblem();
        }

        return forward(req, {
            surface: 'api',
            target: `${searchApiBase()}/api/presentation/components${rest}${req.nextUrl.search}`,
            pass: PRESENTATION_HEADERS,
            unreachable: 'The Presentation API is unreachable.',
        });
    });

const legacy = legacyApi(proxy);

export const GET = legacy;
export const POST = legacy;
export const PUT = legacy;
export const PATCH = legacy;
export const DELETE = legacy;
export const OPTIONS = legacy;
