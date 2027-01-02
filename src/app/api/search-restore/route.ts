import type { NextRequest } from 'next/server';

import { readBoundedText } from '@/lib/proxy/boundedBody';
import { requestSurface } from '@/lib/proxy/caller';
import {
    problem,
    requestInvalidProblem,
    v2NotFoundProblem,
    v2ProblemOf,
} from '@/lib/proxy/problem';
import { forwardSearchRestore, V2_TIMEOUTS } from '@/lib/proxy/v2';
import { asRecord } from '@/lib/asRecord';
import {
    decodeRestorablePermalink,
    ENCODED_PERMALINK_LIMIT,
    PERMALINK_LIMIT,
} from '@/lib/search/permalink';
import { searchV2Enabled } from '@/lib/search/searchV2Setting';

const invalidLink = () =>
    requestInvalidProblem(
        'This edited search link is invalid. Open another link or start a new search.',
    );

const prepare = async (request: NextRequest): Promise<string | Response> => {
    try {
        const text = await readBoundedText(request.body, ENCODED_PERMALINK_LIMIT + 64, {
            fatal: true,
            signal: AbortSignal.any([request.signal, AbortSignal.timeout(V2_TIMEOUTS.bodyIdleMs)]),
        });
        const envelope = text && asRecord(JSON.parse(text));
        if (!envelope || typeof envelope.permalink !== 'string') return invalidLink();

        const state = await decodeRestorablePermalink(envelope.permalink);
        if (!state) return invalidLink();

        const body = JSON.stringify(state);

        return new TextEncoder().encode(body).byteLength <= PERMALINK_LIMIT ? body : invalidLink();
    } catch {
        return invalidLink();
    }
};

export const POST = async (request: NextRequest): Promise<Response> => {
    if (!searchV2Enabled() || requestSurface(request.headers) !== 'website') {
        return v2NotFoundProblem(request.nextUrl.pathname);
    }

    if (
        request.nextUrl.search ||
        ![null, 'identity'].includes(request.headers.get('content-encoding'))
    ) {
        return v2ProblemOf(
            requestInvalidProblem('Send the edited search link as an unencoded JSON body.'),
        );
    }

    const media = request.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase();
    if (media !== 'application/json') {
        return v2ProblemOf(
            problem({
                status: 415,
                code: 'unsupported_media_type',
                detail: 'Send application/json.',
                retryable: false,
                headers: { 'Accept-Post': 'application/json' },
            }),
        );
    }

    return forwardSearchRestore(request, () => prepare(request));
};
