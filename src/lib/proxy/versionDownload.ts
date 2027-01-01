import 'server-only';

import type { NextRequest } from 'next/server';

import { serveVersionDownload } from '@/lib/search/shareDownload';
import type { FileResult, HistoricalVersion } from '@/lib/search/storedFile';
import { endCallerOf } from '@/lib/search/versionShare';
import { VERSION_WITHDRAWN } from '@/lib/search/withdrawn';
import { searchApiBase } from '@/lib/searchApi';

import { missingProblem, problem, unreachableProblem } from './problem';
import { signedInUser } from './v2';

const withHeaders = (response: Response, headers: Record<string, string>): Response => {
    for (const [name, value] of Object.entries(headers)) {
        response.headers.set(name, value);
    }

    return response;
};

/**
 * A 302 to a version's bundle, or to its CSV when it has none (serveVersionDownload), and a
 * problem otherwise, each with `headers`. `archived` reads the file of a version v2 does not know.
 */
export const versionDownloadResponse = async (
    req: NextRequest,
    { specId, contentVersion }: HistoricalVersion,
    headers: Record<string, string>,
    archived?: (version: HistoricalVersion, signal?: AbortSignal) => Promise<FileResult>,
): Promise<Response> => {
    const answer = await serveVersionDownload({
        base: searchApiBase(),
        specId,
        version: contentVersion,
        signal: req.signal,
        nameCaller: endCallerOf(req.headers, await signedInUser(req.headers)),
        archivedVersionFile: archived,
    });
    if (answer.kind === 'redirect') {
        return new Response(null, {
            status: answer.status,
            headers: {
                ...headers,
                Location: answer.location,
                'Cache-Control': 'no-store',
            },
        });
    }
    if (answer.status === 410) {
        return problem({
            status: 410,
            code: answer.code ?? VERSION_WITHDRAWN,
            detail: answer.text,
            retryable: false,
            headers,
            ...(answer.next && { extra: { action: 'fix', next: answer.next } }),
        });
    }
    if (answer.status === 404) return withHeaders(missingProblem(answer.text), headers);
    if (answer.status === 429)
        return problem({
            status: 429,
            code: answer.code ?? 'rate_limited',
            detail: answer.text,
            retryable: answer.code !== 'allowance_exhausted',
            headers: {
                ...headers,
                ...(answer.retryAfter ? { 'Retry-After': answer.retryAfter } : {}),
            },
        });
    if (answer.status === 401)
        return problem({
            status: 401,
            code: answer.code ?? 'unauthenticated',
            detail: answer.text,
            retryable: false,
            headers,
            ...(answer.cause && { extra: { cause: answer.cause } }),
        });
    if (answer.status === 503)
        return problem({
            status: 503,
            code: 'service_unavailable',
            detail: answer.text,
            retryable: true,
            headers: {
                ...headers,
                ...(answer.retryAfter ? { 'Retry-After': answer.retryAfter } : {}),
            },
        });
    return unreachableProblem(answer.text, headers);
};
