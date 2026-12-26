import type { NextRequest } from 'next/server';

import { REFUSAL_MESSAGES } from '@/lib/auth/reader';
import { readerDecision } from '@/lib/auth/requireReader';
import { graphV2Enabled } from '@/lib/graph/v2Paths';
import { requestSurface } from '@/lib/proxy/caller';
import { countAnonymous, forward } from '@/lib/proxy/forward';
import { CONDITIONAL_CORS_HEADERS } from '@/lib/proxy/headers';
import {
    dotSegmentProblem,
    notFoundProblem,
    problem,
    requestInvalidProblem,
} from '@/lib/proxy/problem';
import { forwardablePath } from '@/lib/proxy/surfaces';
import { searchApiBase } from '@/lib/searchApi';

type Context = { params: Promise<{ path: string[] }> };

const NODE_PATH = '/schema/node/';

const READS = new Set([
    '/schema',
    '/schema/search',
    '/schema/terms',
    '/schema/terms/un_system',
    '/schema/usage',
    '/schema/usage/base',
    '/schema/usage/un_system',
]);

const proxy = async (request: NextRequest, { params }: Context): Promise<Response> => {
    const { path } = await params;
    const rest = forwardablePath(path);

    if (rest === undefined) return dotSegmentProblem();

    const node = rest.startsWith(NODE_PATH) && path.length > 2;
    const allowed =
        request.method === 'POST'
            ? rest === '/schema/check'
            : (request.method === 'GET' || request.method === 'HEAD') && (READS.has(rest) || node);

    if (!allowed || requestSurface(request.headers) !== 'website') {
        return notFoundProblem(request.nextUrl.pathname);
    }

    if (node && request.nextUrl.search) {
        return requestInvalidProblem('The node link supplies its ID in the path.');
    }

    const reader = await readerDecision();

    if (reader.kind !== 'admitted') {
        return problem({
            status: reader.kind === 'signed_out' ? 401 : 403,
            code: reader.kind === 'signed_out' ? 'unauthorized' : 'forbidden',
            detail: REFUSAL_MESSAGES[reader.kind],
            retryable: false,
            headers: { 'Cache-Control': 'private, no-store' },
        });
    }

    const firstParty = graphV2Enabled();
    const prefix = firstParty ? '/internal/graph' : '/api/graph';
    const upstream =
        node && firstParty
            ? `/schema/node?${new URLSearchParams({ id: decodeURIComponent(rest.slice(NODE_PATH.length)) })}`
            : `${rest}${request.nextUrl.search}`;

    const response = await forward(request, {
        counted: await countAnonymous(request, 'api', { daily: true }),
        surface: 'api',
        target: `${searchApiBase()}${prefix}${upstream}`,
        firstParty,
        pass: CONDITIONAL_CORS_HEADERS,
        unreachable: 'The Graph API is unreachable.',
        rewrite: async (response) => {
            if (response.status >= 300 && response.status < 400 && response.status !== 304) {
                await response.body?.cancel();
                throw new Error('The Graph Explorer API redirected.');
            }

            return response;
        },
    });

    const conditional =
        (response.ok || response.status === 304) &&
        !response.headers.get('Cache-Control')?.includes('no-store');

    response.headers.set('Cache-Control', conditional ? 'private, no-cache' : 'private, no-store');

    return response;
};

export const GET = proxy;
export const HEAD = proxy;
export const POST = proxy;
