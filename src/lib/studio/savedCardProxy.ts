import 'server-only';

import type { NextRequest } from 'next/server';

import { forward, type ForwardOptions } from '../proxy/forward';

export const forwardSavedCard = async (
    req: NextRequest,
    options: Pick<
        ForwardOptions,
        'target' | 'unreachable' | 'rewrite' | 'sessionUser' | 'visitorToken'
    >,
): Promise<Response> => {
    const reply = await forward(req, { ...options, surface: 'api', firstParty: true });
    reply.headers.set('cache-control', 'private, no-store');

    return reply;
};
