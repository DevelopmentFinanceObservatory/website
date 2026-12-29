import type { NextRequest } from 'next/server';

import {
    missingProblem,
    problem,
    requestInvalidProblem,
    unreachableProblem,
} from '@/lib/proxy/problem';
import { signedInUser } from '@/lib/proxy/v2';
import {
    downloadAllowance,
    readHistoricalVersionDownload,
    readVersionFile,
    resolveRetiredArtifact,
} from '@/lib/search/storedFile';
import { SPEC_SHAPE, VERSION_SHAPE } from '@/lib/search/versionLink';
import { endCallerOf } from '@/lib/search/versionShare';
import { VERSION_WITHDRAWN } from '@/lib/search/withdrawn';
import { serveVersionDownload } from '@/lib/search/shareDownload';
import { searchV2Enabled } from '@/lib/search/searchV2Setting';
import { searchApiBase } from '@/lib/searchApi';

const withHeaders = (response: Response, headers: Record<string, string>): Response => {
    for (const [name, value] of Object.entries(headers)) {
        response.headers.set(name, value);
    }

    return response;
};

// GET /api/version-download/<spec>/<cv> → 302 to the version's stored file.
// A bundle prints this path, which does not change; the route reads the
// manifest at click time and redirects to the stable link of the file
// `storedDownload` picks (readVersionFile). Refusals are problem documents
// (src/lib/proxy/problem): 404 when the API serves no such version or the
// version lists no file to offer; 410 `version_withdrawn` when its data was
// withdrawn; 429 past the `api` allowance, with the
// allowance headers and Retry-After, or past the visitor's own at dfo-apis;
// 401 `unauthenticated` for a build only a signed-in visitor may make; 502 when
// the version read fails. Every
// response after the count carries the allowance headers, so the request log
// records its tier.
export const GET = async (
    req: NextRequest,
    { params }: { params: Promise<{ spec: string; cv: string }> },
) => {
    const allowance = await downloadAllowance(req);

    if (allowance.refusal) {
        return allowance.refusal;
    }

    const { spec, cv } = await params;

    if (!SPEC_SHAPE.test(spec) || !VERSION_SHAPE.test(cv)) {
        return requestInvalidProblem(
            'The spec or content version is not a valid reference.',
            undefined,
            allowance.headers,
        );
    }

    if (searchV2Enabled()) {
        const answer = await serveVersionDownload({
            base: searchApiBase(),
            specId: spec,
            version: cv,
            signal: req.signal,
            nameCaller: endCallerOf(req.headers, await signedInUser(req.headers)),
            archivedVersionFile: readHistoricalVersionDownload,
        });
        if (answer.kind === 'redirect') {
            return new Response(null, {
                status: answer.status,
                headers: {
                    ...allowance.headers,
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
                headers: allowance.headers,
                ...(answer.next && { extra: { action: 'fix', next: answer.next } }),
            });
        }
        if (answer.status === 404)
            return withHeaders(missingProblem(answer.text), allowance.headers);
        if (answer.status === 429)
            return problem({
                status: 429,
                code: answer.code ?? 'rate_limited',
                detail: answer.text,
                retryable: answer.code !== 'allowance_exhausted',
                headers: {
                    ...allowance.headers,
                    ...(answer.retryAfter ? { 'Retry-After': answer.retryAfter } : {}),
                },
            });
        if (answer.status === 401)
            return problem({
                status: 401,
                code: answer.code ?? 'unauthenticated',
                detail: answer.text,
                retryable: false,
                headers: allowance.headers,
                ...(answer.cause && { extra: { cause: answer.cause } }),
            });
        if (answer.status === 503)
            return problem({
                status: 503,
                code: 'service_unavailable',
                detail: answer.text,
                retryable: true,
                headers: {
                    ...allowance.headers,
                    ...(answer.retryAfter ? { 'Retry-After': answer.retryAfter } : {}),
                },
            });
        return unreachableProblem(answer.text, allowance.headers);
    }

    const stored = await readVersionFile({ specId: spec, contentVersion: cv });
    const file = 'url' in stored ? await resolveRetiredArtifact(stored.url, req) : stored;

    if ('status' in file) {
        if (file.status === 410) {
            return problem({
                status: 410,
                code: file.code ?? VERSION_WITHDRAWN,
                detail: file.message,
                retryable: false,
                headers: allowance.headers,
                ...(file.next && { extra: { action: 'fix', next: file.next } }),
            });
        }

        return file.status === 404
            ? withHeaders(missingProblem(file.message), allowance.headers)
            : unreachableProblem(file.message, allowance.headers);
    }

    return new Response(null, {
        status: 302,
        headers: { ...allowance.headers, Location: file.url, 'Cache-Control': 'no-store' },
    });
};
