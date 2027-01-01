import 'server-only';

import { after, type NextRequest } from 'next/server';

import { searchApiBase } from '@/lib/searchApi';
import { visitorToken } from '@/lib/tokens/visitor';

import { countedBucket } from './caller';
import { countAnonymous, forward, sessionId, type ForwardOptions } from './forward';
import { CONDITIONAL_CORS_HEADERS, V2_READ_CORS, type HeaderPass } from './headers';
import { v2DotSegmentProblem, v2ProblemOf } from './problem';
import { logAccount, type AccountPath } from './requestLog';
import { forwardablePath } from './surfaces';

/**
 * The `/v2/*` gateway: dfo-apis's `/v2` routes mirrored 1:1 under the site's `/v2/*`, so each path
 * the API names opens on the site as the API wrote it.
 *
 * - Counting: dfo-apis counts every `/v2` caller the site names, so its 429s and `X-RateLimit-*`
 *   headers come back as it sent them. The site names a valid key's account, else the signed-in
 *   user's, else the address. dfo-apis counts an account on the signed-in tier and never in the
 *   anonymous pool of its address.
 * - Address digest: dfo-apis keys an anonymous IPv6 caller by its /56, so the x-dfo-caller digest
 *   folds the address to the same block (countedBucket in ./caller). The site's counts fold by /64.
 * - CORS: dfo-apis answers it, and refuses a `/v2` POST from an Origin off its first-party list, so
 *   the Origin must go up.
 * - Request headers: dfo-apis answers a component create without an `Idempotency-Key` 400, and a
 *   POST with a `Content-Encoding` other than `identity` 400, so both go up. `Cache-Tag` comes back
 *   because the edge purges a withdrawn version by it.
 * - A file's 302 to signed storage goes back `no-store`, as dfo-apis sent it.
 * - Every answer the gateway makes itself is a problem in the v2 contract's shape (v2ProblemOf),
 *   readable from any origin on a GET or HEAD.
 */
export const V2_HEADERS: HeaderPass = {
    request: [
        ...CONDITIONAL_CORS_HEADERS.request,
        'if-match',
        'idempotency-key',
        'prefer',
        'content-encoding',
        'x-dfo-write-token',
    ],
    response: [
        ...CONDITIONAL_CORS_HEADERS.response,
        'preference-applied',
        'content-location',
        'link',
        'cache-tag',
        'x-ratelimit-limit',
        'x-ratelimit-remaining',
        'x-ratelimit-reset',
        'accept-post',
        'accept-patch',
        'deprecation',
        'sunset',
    ],
};

/**
 * A `dataset_resubmit` in dfo-apis reads until `resubmit_full_read_timeout_s` (90 s) and its answer
 * then has `finalise_grace_s` (2 s) to land (src/dfo_apis/search/runtime/config.py). The gateway's
 * cap sits 3 s above it.
 */
export const ROUTE_4_STREAM_MS = (90 + 2 + 3) * 1000;

/** The longest `Prefer: wait` the contract takes is 60 s. */
export const V2_TIMEOUTS = {
    headersMs: 75_000,
    bodyIdleMs: 20_000,
    streamMs: ROUTE_4_STREAM_MS,
};

// The `/v2` paths whose contract operation reads no Authorization (`x-reads-headers`).
const NO_CREDENTIAL =
    /^(?:|\/openapi\.json|\/graph\/.*|\/datasets\/[^/]+(?:\/versions(?:\/[^/]+)?)?)$/;

/** `path` is below `/v2`. */
export const readsCredential = (method: string, path: string): boolean =>
    (method !== 'GET' && method !== 'HEAD') || !NO_CREDENTIAL.test(path);

const readSessionUser = async (headers: Headers): Promise<string | null> => {
    const { auth } = await import('@/lib/auth/auth');

    return (await auth.api.getSession({ headers }))?.user.id ?? null;
};

export const gatewayDeps = {
    sessionUser: readSessionUser,
    afterResponse: after as (task: () => Promise<void>) => void,
};

/** Null for a guest, for a request with no cookie, and when the session cannot be read in time. */
export const signedInUser = async (headers: Headers): Promise<string | null> =>
    headers.has('cookie') ? sessionId(() => gatewayDeps.sessionUser(headers)) : null;

type GatewayOptions = Pick<
    ForwardOptions,
    'requireVisitor' | 'identityEncoding' | 'firstParty' | 'body' | 'admit' | 'ignoresCredential'
>;

const publicAnswer = async (req: NextRequest, answer: Promise<Response>): Promise<Response> => {
    const made = await answer;

    if (req.method === 'GET' || req.method === 'HEAD') {
        for (const [name, value] of Object.entries(V2_READ_CORS)) made.headers.set(name, value);
    }

    return made;
};

const forwardGateway = (
    req: NextRequest,
    path: string,
    options: GatewayOptions = {},
): Promise<Response> =>
    forward(req, {
        ...options,
        surface: 'api',
        target: `${searchApiBase()}${path}${req.nextUrl.search}`,
        pass: V2_HEADERS,
        callerBucket: countedBucket,
        timeouts: V2_TIMEOUTS,
        unreachable: 'The API is unreachable.',
        upstreamCounts: true,
        visitorToken,
        passKey: !options.firstParty,
        // A call with no cookie is a guest, and reads no session.
        sessionUser: req.headers.has('cookie')
            ? () => gatewayDeps.sessionUser(req.headers)
            : undefined,
        ownAnswer: options.firstParty
            ? v2ProblemOf
            : (answer) => publicAnswer(req, v2ProblemOf(answer)),
    });

/** The request line counts the search. This is written after the stream, so it delays nothing. */
const logSearchAccount = (req: NextRequest, path: AccountPath): void => {
    if (req.headers.has('cookie')) {
        gatewayDeps.afterResponse(() =>
            logAccount(req.headers, path, () => gatewayDeps.sessionUser(req.headers)),
        );
    }
};

export const forwardSearchRestore = (
    req: NextRequest,
    prepare: () => Promise<string | Response>,
): Promise<Response> => {
    logSearchAccount(req, '/api/search-restore');

    return forwardGateway(req, '/internal/search/restore', {
        firstParty: true,
        ignoresCredential: true,
        // Bounds work on invalid compressed links before the Search API has a request to count.
        admit: async () => (await countAnonymous(req, 'api', { daily: false })).refusal ?? null,
        body: prepare,
    });
};

export const forwardSearchCatalogue = (req: NextRequest): Promise<Response> =>
    forwardGateway(req, '/internal/search/catalogue', {
        firstParty: true,
        ignoresCredential: true,
    });

export const forwardV2 = (req: NextRequest, segments: readonly string[]): Promise<Response> => {
    const rest = forwardablePath(segments);

    if (rest === undefined) {
        return publicAnswer(req, v2DotSegmentProblem());
    }

    if (req.method === 'POST' && rest === '/search/resolve') {
        logSearchAccount(req, '/v2/search/resolve');
    }

    return forwardGateway(req, `/v2${rest}`, {
        ignoresCredential: !readsCredential(req.method, rest),
        requireVisitor: req.method === 'POST' && segments[0] === 'components',
        identityEncoding:
            segments[0] === 'components' &&
            segments.length === 2 &&
            (req.method === 'GET' || req.method === 'HEAD'),
    });
};

/**
 * `/v/{cv}` is the address a version's `cite_as` prints. dfo-apis answers a browser the version's
 * landing page and any other client a 303 to a `/v2` path. It is a `/v2` read under another prefix,
 * so it keeps the gateway's headers and counts.
 */
export const forwardCitation = (
    req: NextRequest,
    segments: readonly string[],
): Promise<Response> => {
    const rest = forwardablePath(segments);

    return rest === undefined
        ? publicAnswer(req, v2DotSegmentProblem())
        : forwardGateway(req, `/v${rest}`, { ignoresCredential: true });
};
