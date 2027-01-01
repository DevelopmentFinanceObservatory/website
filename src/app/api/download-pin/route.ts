import type { NextRequest } from 'next/server';

import { LIMIT_TIER_HEADER } from '@/lib/proxy/access';
import { readBoundedText } from '@/lib/proxy/boundedBody';
import { clientIp } from '@/lib/proxy/forward';
import { problem, rateLimitedProblem, requestInvalidProblem } from '@/lib/proxy/problem';
import { rateHeaders } from '@/lib/proxy/rateHeaders';
import { hit } from '@/lib/proxy/rateLimit';
import {
    citeDownloadedVersion,
    MAX_DOWNLOAD_PIN_BODY,
    parseDownloadPin,
    VERSION_NOT_KEPT,
} from '@/lib/search/snapshot';
import { endCallerOf } from '@/lib/search/versionShare';
import { isWithdrawal, VERSION_WITHDRAWN } from '@/lib/search/withdrawn';
import { searchApiBase } from '@/lib/searchApi';
import { mintDownloadCitationToken } from '@/lib/tokens/sign';

// For a page loaded before a deployment, which retries a 5xx up to three times and treats a 4xx as
// final. `keep` is the version's CSV digest. Citing the version keeps the version link in the
// bundle opening.
//
// A body without `keep` comes from a page loaded before `/v2` downloads and answers 410
// `route_removed`. A citation the API refuses, or cannot take right away, is logged and left for a
// later download to retry. The reader sees the detail of a 410 `version_withdrawn`. The request log
// reads and removes `x-dfo-limit-tier`.
export const POST = async (req: NextRequest) => {
    // A citation writes to the API, so it has its own small allowance.
    const verdict = await hit('pin', clientIp(req));
    const response = verdict.allowed
        ? await pin(req)
        : rateLimitedProblem(verdict, rateHeaders(verdict));

    response.headers.set(LIMIT_TIER_HEADER, 'address');

    return response;
};

const pin = async (req: NextRequest): Promise<Response> => {
    const text = await readBoundedText(req.body, MAX_DOWNLOAD_PIN_BODY).catch((error: unknown) => {
        // A client that hangs up mid-body, for one.
        console.error('download-pin: the body could not be read', {
            error: error instanceof Error ? error.message : String(error),
        });

        return undefined;
    });

    if (text === undefined) {
        return requestInvalidProblem('The request body could not be read.');
    }

    if (text === null) {
        return problem({
            status: 413,
            code: 'payload_too_large',
            detail: `The request body is over ${MAX_DOWNLOAD_PIN_BODY} bytes.`,
            retryable: false,
        });
    }

    const body = parseDownloadPin(text);

    if (!body) {
        return requestInvalidProblem('The request body is not a download pin.');
    }

    const { keep } = body;

    if (keep === null) {
        return problem({
            status: 410,
            code: 'route_removed',
            detail: 'Reload the page to download this version.',
            retryable: false,
        });
    }

    // Outside the try, so a missing SEARCH_API_BASE is a 500 rather than a 502.
    const base = searchApiBase();

    try {
        await citeDownloadedVersion({
            base,
            specId: body.specId,
            contentVersion: body.contentVersion,
            artifactDigest: keep,
            nameCaller: endCallerOf(req.headers, null),
            mintToken: mintDownloadCitationToken,
        });

        return new Response(null, { status: 204 });
    } catch (error) {
        // The download already happened, so the log is the only place this shows.
        const { message, cause } = error as Error;

        console.error('download-pin: the version frame is not pinned', {
            spec: body.specId,
            cv: body.contentVersion,
            error: message,
            cause: cause instanceof Error ? cause.message : undefined,
        });

        if (isWithdrawal(error)) {
            return problem({
                status: 410,
                code: VERSION_WITHDRAWN,
                detail: message,
                retryable: false,
            });
        }

        if (message === VERSION_NOT_KEPT) {
            return problem({
                status: 409,
                code: VERSION_NOT_KEPT,
                detail: 'The API does not hold this version, so the version link in the file may expire.',
                retryable: false,
            });
        }

        return problem({
            status: 502,
            code: 'pin_refused',
            detail: 'The version could not be pinned. A retry or a later download tries again.',
            // The API's refusal that caused this can be transient.
            retryable: true,
        });
    }
};
