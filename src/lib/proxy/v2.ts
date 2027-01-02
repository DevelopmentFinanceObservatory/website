import 'server-only';

import { after, type NextRequest } from 'next/server';

import { graphV2Enabled } from '@/lib/graph/v2Paths';
import { versionsEnabled } from '@/lib/search/versionsSetting';
import { searchApiBase } from '@/lib/searchApi';
import { visitorTokensEnabled } from '@/lib/tokens/sign';
import { visitorToken } from '@/lib/tokens/visitor';

import { countedBucket } from './caller';
import { countAnonymous, forward, type ForwardOptions } from './forward';
import { CONDITIONAL_CORS_HEADERS, V2_READ_CORS, type HeaderPass } from './headers';
import { v2DotSegmentProblem, v2NotFoundProblem, v2ProblemOf } from './problem';
import type { Surface } from './rateLimit';
import { logAccount, type AccountPath } from './requestLog';
import { forwardablePath } from './surfaces';

/**
 * The `/v2/*` gateway: dfo-apis's `/v2` routes mirrored 1:1 under the site's
 * own `/v2/*` (src/app/v2), while V2_VERSIONS_ENABLED is on
 * (src/lib/search/versionsSetting). The API names its own paths as `/v2/...`
 * (a job's `Location`, a version's `href`, a file's `href`), so each opens on
 * the site as the API wrote it. Off, every `/v2/*` path answers the 404
 * problem document of an unknown path and nothing is forwarded.
 *
 * Each call goes through forward() with the key check, caller naming and
 * caching rule an /api/v1 call has (src/lib/proxy/forward), and no allowance
 * of the site's: dfo-apis counts every `/v2` caller the site names
 * (`upstreamCounts`), so its 429s and `X-RateLimit-*` headers come back as it
 * sent them. A key is checked on the surface its route group names, `datasets`
 * for the datasets and jobs routes and `api` for the rest. Beyond the default
 * headers, a call carries CONDITIONAL_CORS_HEADERS each way
 * (src/lib/proxy/headers), since dfo-apis answers CORS on `/v2` itself, and
 * the Origin it reads also decides a `/v2` POST: one off dfo-apis's
 * first-party list is refused 403 (src/dfo_apis/v2/checks.py in dfo-apis), so
 * a cross-origin `/v2` POST stays refused. It also carries up `Prefer` (the
 * wait a version request or job read takes), `If-Match`, the
 * `Idempotency-Key` without which dfo-apis answers a component create 400, and
 * `Content-Encoding`, which that POST check refuses with a 400 unless it is
 * `identity`, and back `Preference-Applied`, `Content-Location`, `Link`, `Cache-Tag` (the version a
 * dataset or version read names, by which the edge purges a withdrawn
 * version), the `X-RateLimit-*` headers, the `Accept-Post` or `Accept-Patch`
 * of a 415 `unsupported_media_type`, and the `Deprecation` and `Sunset` notice
 * of a changing operation. `WWW-Authenticate`, `Server-Timing` and
 * `x-dfo-trace-id` come back on every route (./headers). The caller's
 * `X-API-Key` and `Authorization` never go up: a key is checked here and the
 * call goes on with the site's token for its account. The gateway answers a bad credential
 * itself, as the contract says (identifyCaller in ./access), on the routes that read one. A file's 302 to signed storage
 * goes back as dfo-apis sent it, `no-store`, so the browser fetches the bytes
 * itself.
 * `POST /v2/search/resolve` with `Accept: text/event-stream` answers an
 * event stream, which forward() relays unread, each event as dfo-apis sends
 * it.
 *
 * Every answer the gateway makes itself, a key refusal or an unreachable API, is a problem in the v2 contract's shape (v2ProblemOf in
 * ./problem), the shape dfo-apis's own `/v2` problems take, so a client reads
 * every `/v2` problem by its `code` and `action` alike. On a GET or HEAD it
 * carries V2_READ_CORS, as dfo-apis answers a `/v2` read to any origin.
 *
 * dfo-apis counts a relayed caller in the tier the site vouches for. The site
 * names one caller in x-dfo-caller: a valid API key's account, else the
 * signed-in user's account for a call with the site's session cookie
 * (`sessionUser` in ./forward), else the address. dfo-apis counts an account
 * on the signed-in tier and never in the anonymous pool of its address.
 *
 * dfo-apis keys an anonymous `/v2` caller's IPv6 address by its /56. The
 * x-dfo-caller digest every `/v2` call carries folds the address to the same
 * block (countedBucket in ./caller, which a Studio visitor's key uses
 * too), so a client counts alike whether it calls dfo-apis directly, through
 * the site or through Studio. /api/v1 calls fold by /64.
 */
export const V2_HEADERS: HeaderPass = {
    request: [
        ...CONDITIONAL_CORS_HEADERS.request,
        'if-match',
        'idempotency-key',
        'prefer',
        'content-encoding',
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
 * The longest route 4's stream can run in dfo-apis: a `dataset_resubmit`
 * reads until `resubmit_full_read_timeout_s` (90 s) and the answer then has
 * `finalise_grace_s` (2 s) to land, which `request_budget`
 * (src/dfo_apis/search/runtime/config.py, src/search/engine/core.py) adds up as
 * the request's `hard` deadline. The gateway's cap sits 3 s above it.
 */
export const ROUTE_4_STREAM_MS = (90 + 2 + 3) * 1000;

/**
 * How long the gateway waits on dfo-apis (forward's `timeouts`): its
 * headers for the longest `Prefer: wait` the contract takes (60 s) and a
 * margin, and each chunk of a buffered body. An event stream answers its
 * headers at once, its reader holds its own stall timeout, and `streamMs`
 * caps its whole duration.
 */
export const V2_TIMEOUTS = {
    headersMs: 75_000,
    bodyIdleMs: 20_000,
    streamMs: ROUTE_4_STREAM_MS,
};

const DATASETS_GROUPS = new Set(['datasets', 'jobs']);

/** The surface a `/v2` path checks a key on, by its first segment. */
export const v2Surface = (segments: readonly string[]): Surface =>
    DATASETS_GROUPS.has(segments[0] ?? '') ? 'datasets' : 'api';

// The `/v2` paths whose contract operation reads no Authorization (`x-reads-headers`).
const NO_CREDENTIAL =
    /^(?:|\/openapi\.json|\/graph\/.*|\/datasets\/[^/]+(?:\/versions(?:\/[^/]+)?)?)$/;

/** Whether the `/v2` operation at `path`, below `/v2`, reads a caller's credential. */
export const readsCredential = (method: string, path: string): boolean =>
    (method !== 'GET' && method !== 'HEAD') || !NO_CREDENTIAL.test(path);

/** The signed-in user's id of a call carrying `headers`, null for a guest. */
const readSessionUser = async (headers: Headers): Promise<string | null> => {
    const { auth } = await import('@/lib/auth/auth');

    return (await auth.api.getSession({ headers }))?.user.id ?? null;
};

/** What the gateway reads and schedules beyond the call. A test swaps a field for a fake. */
export const gatewayDeps = {
    sessionUser: readSessionUser,
    afterResponse: after as (task: () => Promise<void>) => void,
};

type GatewayOptions = Pick<
    ForwardOptions,
    | 'surface'
    | 'requireVisitor'
    | 'identityEncoding'
    | 'firstParty'
    | 'body'
    | 'admit'
    | 'ignoresCredential'
>;

/** `answer`, which the gateway made for `req` itself, readable from any origin where `req` is a read. */
const publicAnswer = async (req: NextRequest, answer: Promise<Response>): Promise<Response> => {
    const made = await answer;

    if (req.method === 'GET' || req.method === 'HEAD') {
        for (const [name, value] of Object.entries(V2_READ_CORS)) made.headers.set(name, value);
    }

    return made;
};

/** Forwards `req` to `path` on dfo-apis as every gateway call goes. */
const forwardGateway = (
    req: NextRequest,
    path: string,
    options: GatewayOptions,
): Promise<Response> =>
    forward(req, {
        ...options,
        target: `${searchApiBase()}${path}${req.nextUrl.search}`,
        pass: V2_HEADERS,
        callerBucket: countedBucket,
        timeouts: V2_TIMEOUTS,
        unreachable: 'The API is unreachable.',
        upstreamCounts: true,
        visitorToken: visitorTokensEnabled() ? visitorToken : undefined,
        // A call with no cookie is a guest, and reads no session.
        sessionUser: req.headers.has('cookie')
            ? () => gatewayDeps.sessionUser(req.headers)
            : undefined,
        ownAnswer: options.firstParty
            ? v2ProblemOf
            : (answer) => publicAnswer(req, v2ProblemOf(answer)),
    });

/**
 * Writes the account line (AccountLogEntry in ./requestLog) of a signed-in search. The line links
 * a caller to an account; the request line is what counts the search. It is written after the
 * stream ends, so it adds nothing to the response.
 */
const logSearchAccount = (req: NextRequest, path: AccountPath): void => {
    if (req.headers.has('cookie')) {
        gatewayDeps.afterResponse(() =>
            logAccount(req.headers, path, () => gatewayDeps.sessionUser(req.headers)),
        );
    }
};

/** Sends a validated edited-link request to the one private Search restore operation. */
export const forwardSearchRestore = (
    req: NextRequest,
    prepare: () => Promise<string | Response>,
): Promise<Response> => {
    logSearchAccount(req, '/api/search-restore');

    return forwardGateway(req, '/internal/search/restore', {
        surface: 'api',
        firstParty: true,
        ignoresCredential: true,
        // Bound work on invalid compressed links before the Search API has a request to count.
        admit: async () => (await countAnonymous(req, 'api', { daily: false })).refusal ?? null,
        body: prepare,
    });
};

export const forwardSearchCatalogue = (req: NextRequest): Promise<Response> =>
    forwardGateway(req, '/internal/search/catalogue', {
        surface: 'api',
        firstParty: true,
        ignoresCredential: true,
    });

/** Forwards `req`, whose path below `/v2` is `segments`, to dfo-apis's `/v2`. */
export const forwardV2 = (req: NextRequest, segments: readonly string[]): Promise<Response> => {
    if (!versionsEnabled() && !(segments[0] === 'graph' && graphV2Enabled())) {
        return publicAnswer(req, v2NotFoundProblem(req.nextUrl.pathname));
    }

    const rest = forwardablePath(segments);

    if (rest === undefined) {
        return publicAnswer(req, v2DotSegmentProblem());
    }

    if (req.method === 'POST' && rest === '/search/resolve') {
        logSearchAccount(req, '/v2/search/resolve');
    }

    return forwardGateway(req, `/v2${rest}`, {
        surface: v2Surface(segments),
        ignoresCredential: !readsCredential(req.method, rest),
        requireVisitor: req.method === 'POST' && segments[0] === 'components',
        identityEncoding:
            segments[0] === 'components' &&
            segments.length === 2 &&
            (req.method === 'GET' || req.method === 'HEAD'),
    });
};

/**
 * Forwards `req` to a version's citation link on dfo-apis, `/v/{cv}` with `segments` below `/v`,
 * the address a version's `cite_as` prints. dfo-apis answers a browser the version's landing page
 * and any other client a 303 to a `/v2` path, which opens on the site. It is a `/v2` read under
 * another prefix, so it keeps the gateway's switch, headers and counts.
 */
export const forwardCitation = (
    req: NextRequest,
    segments: readonly string[],
): Promise<Response> => {
    if (!versionsEnabled()) {
        return publicAnswer(req, v2NotFoundProblem(req.nextUrl.pathname));
    }

    const rest = forwardablePath(segments);

    return rest === undefined
        ? publicAnswer(req, v2DotSegmentProblem())
        : forwardGateway(req, `/v${rest}`, { surface: 'datasets', ignoresCredential: true });
};
