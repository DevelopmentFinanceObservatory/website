import type { NextRequest } from 'next/server';

import { LIMIT_TIER_HEADER } from '@/lib/proxy/access';
import { readBoundedText } from '@/lib/proxy/boundedBody';
import { clientIp } from '@/lib/proxy/forward';
import { problem, rateLimitedProblem, requestInvalidProblem } from '@/lib/proxy/problem';
import { rateHeaders } from '@/lib/proxy/rateHeaders';
import { hit } from '@/lib/proxy/rateLimit';
import { getUser } from '@/lib/auth/session';
import {
    citeDownloadedVersion,
    keepDownloadedVersion,
    MAX_DOWNLOAD_PIN_BODY,
    parseDownloadPin,
    pinVersionFrame,
    VERSION_NOT_KEPT,
} from '@/lib/search/snapshot';
import { needsPin, pinVersionOnce } from '@/lib/search/versionPin';
import { endCallerOf } from '@/lib/search/versionShare';
import { VERSION_WITHDRAWN, WITHDRAWN_TEXT } from '@/lib/search/withdrawn';
import { searchApiBase } from '@/lib/searchApi';
import { mintDownloadCitationToken } from '@/lib/tokens/sign';

// Bounds the poll of an over-budget mint; each upstream call carries
// its own timeout (see lib/search/snapshot).
const CAPTURE_POLL_DEADLINE_MS = 50_000;

// POST /api/download-pin { specId, contentVersion, definition } → 204
// The search page and the share download page post here after a download's mint
// returns, and wait for the answer before they report the download finished:
// they retry a 5xx up to three times, treat a 4xx as final, and give up after
// a minute (pinDownloadedVersion in lib/search/searchClient). The route pins one artifact per version: the first the
// version lists, minted when it lists none. That keeps the version link in
// the bundle opening and the version's rows readable. The pin needs the
// site's own principal, so it runs here, once per version per instance
// (pinVersionOnce). Without DFO_PRINCIPAL there is nothing to pin with,
// quietly. Every call counts against the pin allowance
// before its body is read. A body over MAX_DOWNLOAD_PIN_BODY bytes is refused
// 413 as soon as the count passes it, chunked or not, and a malformed one
// fails parseDownloadPin. A pin the door refuses, or cannot take right now, is
// logged with the door's detail and left unpinned for a later download to
// retry. A `/v2` bundle download posts `keep`, its version's CSV digest: the
// route keeps that version on the pin door as a snapshot share does
// (keepDownloadedVersion), naming the end caller as the `/v2` gateway would,
// and answers 409 `version_not_kept` when dfo-apis keeps no v2 version
// (DFO_V2_KEEPING off). A version whose data was withdrawn answers 410
// `version_withdrawn`. With V2_DOWNLOAD_CITATIONS_ENABLED, a v2 download
// cites through /v2/components using the website's own subject. Every refusal
// is a problem document (src/lib/proxy/problem). Every
// answer names the address's count in x-dfo-limit-tier, which the request log
// (src/lib/proxy/requestLog) reads and removes.
export const POST = async (req: NextRequest) => {
    // A pin can mint, so it has its own small allowance.
    const verdict = await hit('pin', clientIp(req));
    const response = verdict.allowed
        ? await pin(req)
        : rateLimitedProblem(verdict, rateHeaders(verdict));

    response.headers.set(LIMIT_TIER_HEADER, 'address');

    return response;
};

// The pin of a call the allowance admitted.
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
    const cite = keep !== null && process.env.V2_DOWNLOAD_CITATIONS_ENABLED === 'true';

    if (!cite && !needsPin(body)) {
        return new Response(null, { status: 204 });
    }

    // Outside the try, so a missing SEARCH_API_BASE is a 500 rather than a 502.
    const base = searchApiBase();

    try {
        if (cite) {
            await citeDownloadedVersion({
                base,
                specId: body.specId,
                contentVersion: body.contentVersion,
                artifactDigest: keep,
                nameCaller: endCallerOf(req.headers, null),
                mintToken: mintDownloadCitationToken,
            });

            return new Response(null, { status: 204 });
        }

        const userId = keep ? ((await getUser())?.id ?? null) : null;

        await pinVersionOnce(body, (principal) =>
            keep
                ? keepDownloadedVersion({
                      base,
                      specId: body.specId,
                      contentVersion: body.contentVersion,
                      artifactDigest: keep,
                      principal,
                      nameCaller: endCallerOf(req.headers, userId),
                  })
                : pinVersionFrame({
                      base,
                      specId: body.specId,
                      contentVersion: body.contentVersion,
                      definition: body.definition,
                      principal,
                      pollDeadlineMs: CAPTURE_POLL_DEADLINE_MS,
                  }),
        );

        return new Response(null, { status: 204 });
    } catch (error) {
        // The download already happened; the log is the only place this shows.
        const { message, cause } = error as Error;
        const code = (error as { code?: unknown }).code;

        console.error('download-pin: the version frame is not pinned', {
            spec: body.specId,
            cv: body.contentVersion,
            error: message,
            cause: cause instanceof Error ? cause.message : undefined,
        });

        // A failed operation names its refusal by `code`, a refused door by
        // the message.
        if (message === VERSION_WITHDRAWN || code === VERSION_WITHDRAWN) {
            return problem({
                status: 410,
                code: VERSION_WITHDRAWN,
                detail: WITHDRAWN_TEXT,
                retryable: false,
            });
        }

        if (message === VERSION_NOT_KEPT) {
            return problem({
                status: 409,
                code: VERSION_NOT_KEPT,
                detail: 'The API keeps no v2 version, so the version link in the file may expire.',
                retryable: false,
            });
        }

        return problem({
            status: 502,
            code: 'pin_refused',
            detail: 'The version could not be pinned. A retry or a later download tries again.',
            // pinVersionOnce forgets a failed version, so the next call pins it
            // afresh, and the door's refusal that caused this can be transient.
            retryable: true,
        });
    }
};
