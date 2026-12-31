import { NextRequest } from 'next/server';

import { refuseCrossOrigin } from '@/lib/apiKeys/sameOrigin';
import { apiReferenceServed } from '@/lib/docs/reference/reference';
import {
    playgroundCall,
    type PlaygroundHandler,
    type PlaygroundRoute,
} from '@/lib/proxy/playground';
import { notFoundProblem } from '@/lib/proxy/problem';
import { forwardCitation, forwardV2 } from '@/lib/proxy/v2';

// The docs API reference's playground (src/lib/proxy/playground): a call to a
// /v2 path or a citation link, handed to the gateway its own route uses
// (src/app/v2, src/app/v).
const CITATION_PATHS = new Set(['', 'data']);
const citation: PlaygroundHandler = (req, segments) =>
    segments.length <= 2 && CITATION_PATHS.has(segments[1] ?? '')
        ? forwardCitation(req, segments)
        : Promise.resolve(notFoundProblem(req.nextUrl.pathname));

const ROUTES: PlaygroundRoute[] = [
    {
        prefix: '/v2',
        segments: 'any',
        handlers: {
            GET: forwardV2,
            POST: forwardV2,
            PUT: forwardV2,
            PATCH: forwardV2,
            DELETE: forwardV2,
        },
    },
    { prefix: '/v', segments: 'some', handlers: { GET: citation } },
];

export const POST = (req: NextRequest) => {
    // The proxy serves the reference pages' Try-it box, so it answers only
    // while they are served.
    if (!apiReferenceServed(process.env)) {
        return notFoundProblem(req.nextUrl.pathname);
    }

    // A form on another site could POST here with the reader's cookies. The
    // playground's own fetch is same-origin and carries an Origin header.
    const crossOrigin = refuseCrossOrigin(req);

    if (crossOrigin) {
        return crossOrigin;
    }

    return playgroundCall(req, ROUTES, (url, init) => new NextRequest(url, init));
};
