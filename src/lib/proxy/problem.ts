/**
 * The problem documents the proxy answers with when it refuses a call
 * itself: a route it does not have (404), a spent allowance (429), an
 * upstream it cannot reach (502, 503), a bad API key (401), a publishable
 * key used from an origin it does not name (403). They are in
 * the shape dfo-apis uses for its own refusals (the docs page
 * /docs/api/conventions, "Problem details"): `application/problem+json` with the registry `code`, a
 * `trace_id` repeated in the `x-dfo-trace-id` header, and `retryable`. A
 * client such as the SDK branches on `code`, so a bare status or a body
 * without one reads as a refusal with no cause. Kept apart from the route so
 * `node --test` can load it.
 */
import { linkedDocsHref } from '../docs/nav.ts';

export const TITLES = {
    400: 'Bad Request',
    401: 'Unauthorized',
    403: 'Forbidden',
    404: 'Not Found',
    405: 'Method Not Allowed',
    409: 'Conflict',
    410: 'Gone',
    413: 'Content Too Large',
    422: 'Unprocessable Content',
    429: 'Too Many Requests',
    502: 'Bad Gateway',
    503: 'Service Unavailable',
} as const;

export type ProblemStatus = keyof typeof TITLES;

/**
 * The codes the API's refusal registry or the client contract's
 * `proxy-codes.json` holds, so `/codes/<code>` resolves to a page. Any other
 * code the site refuses with is its own, and its `type` is `about:blank`.
 */
export const REGISTRY_CODES = [
    'allowance_exhausted',
    'invalid_api_key',
    'request_invalid',
    'not_found',
    'origin_not_allowed',
    'rate_limited',
    'transient_unavailable',
] as const;

const registryCodes: ReadonlySet<string> = new Set(REGISTRY_CODES);

type ProblemInit = {
    status: ProblemStatus;
    code: string;
    detail: string;
    retryable: boolean;
    // Sent with the document, such as Retry-After or the X-RateLimit-* set.
    headers?: Record<string, string>;
    // Members the code defines beyond the common set. They never replace one
    // of the common members.
    extra?: Record<string, unknown>;
};

/** A problem document for `code`, with a fresh trace id. */
export const problem = ({
    status,
    code,
    detail,
    retryable,
    headers,
    extra,
}: ProblemInit): Response => {
    const traceId = crypto.randomUUID().replaceAll('-', '');

    return Response.json(
        {
            ...extra,
            type: registryCodes.has(code) ? `/codes/${code}` : 'about:blank',
            title: TITLES[status],
            status,
            detail,
            code,
            trace_id: traceId,
            retryable,
        },
        {
            status,
            headers: {
                'Cache-Control': 'no-cache',
                ...headers,
                'Content-Type': 'application/problem+json',
                'x-dfo-trace-id': traceId,
            },
        },
    );
};

/** A 404 `not_found` problem document that says what is missing. */
export const missingProblem = (detail: string): Response =>
    problem({ status: 404, code: 'not_found', detail, retryable: false });

/** A 404 problem document for the route `path`. */
export const notFoundProblem = (path: string): Response =>
    missingProblem(`There is no route ${path}.`);

/**
 * A 400 `request_invalid` problem document. `pointer` names the invalid
 * member of the request body, such as `/mode`, when one is at fault.
 * `headers` go out with the document.
 */
export const requestInvalidProblem = (
    detail: string,
    pointer?: string,
    headers?: Record<string, string>,
): Response =>
    problem({
        status: 400,
        code: 'request_invalid',
        detail,
        retryable: false,
        headers,
        extra: pointer ? { pointer } : undefined,
    });

/** The 400 `request_invalid` refusal of a path segment that would leave its
 *  surface once forwarded (`isForwardablePath` in ./surfaces). */
export const dotSegmentProblem = (): Response =>
    requestInvalidProblem('A path segment cannot be `.` or `..`, or contain `/` or `\\`.');

/** A 401 `unauthorized` problem document: the call needs a signed-in account. */
export const unauthorizedProblem = (): Response =>
    problem({
        status: 401,
        code: 'unauthorized',
        detail: 'Sign in to make this request.',
        retryable: false,
    });

/**
 * A 401 `invalid_api_key` problem document: the call's API key is unknown,
 * disabled, expired or malformed. The call is not treated as anonymous.
 * No `WWW-Authenticate`, which would send a client looking for OAuth.
 * `headers` are the rate headers and limit tier of a call that was counted
 * before its key was found invalid.
 */
export const invalidKeyProblem = (headers?: Record<string, string>): Response =>
    problem({
        status: 401,
        code: 'invalid_api_key',
        detail: 'The API key is not valid. Check the key, or leave it off to call without one.',
        retryable: false,
        headers,
    });

const ORIGIN_REFUSALS = {
    'no-origin':
        'A publishable API key works only from a web page on one of its allowed origins, and this call sends no Origin header. Call from a server with a secret key (dfo_k_…) instead.',
    'not-listed':
        "This page's origin is not one of the publishable API key's allowed origins. The key's owner can add it in the account's API key panel.",
    'not-publishable':
        'A web page on another site may call the API only with a publishable API key (dfo_p_…) that lists its origin. Keep secret keys on servers.',
} as const;

/**
 * A 403 `origin_not_allowed` problem document, for `reason`: a call with a
 * publishable key (`dfo_p_…`) sent no Origin header (`no-origin`) or one the
 * key does not list (`not-listed`), or a page on a foreign origin sent a key
 * header with anything else (`not-publishable`). Not retryable, since the
 * same call from the same place is refused again.
 */
export const originNotAllowedProblem = (reason: keyof typeof ORIGIN_REFUSALS): Response =>
    problem({
        status: 403,
        code: 'origin_not_allowed',
        detail: ORIGIN_REFUSALS[reason],
        retryable: false,
    });

/** A 400 `request_invalid` problem document: two different keys on one call. */
export const conflictingKeysProblem = (): Response =>
    requestInvalidProblem(
        'The Authorization bearer and X-API-Key carry different API keys. Send one key.',
    );

// A 429 `rate_limited` problem document whose detail ends with `more`.
const limitedProblem = (
    { limit, reset }: { limit: number; reset: number },
    headers: Record<string, string>,
    scope: RateScope,
    more = '',
): Response =>
    problem({
        status: 429,
        code: 'rate_limited',
        detail: `Too many requests: ${limit} per window per ${scope}. Try again in ${reset}s.${more}`,
        retryable: true,
        headers: { ...headers, 'Retry-After': String(reset) },
    });

/** Whose per-window allowance a 429 `rate_limited` says is spent. */
export type RateScope = 'visitor' | 'address' | 'account';

/**
 * A 429 `rate_limited` problem document; `headers` carry the rate headers.
 * `scope` says whose allowance is spent: the visitor's (the site's visitor
 * token), the caller's address or, for a call with an API key, its account.
 */
export const rateLimitedProblem = (
    verdict: { limit: number; reset: number },
    headers: Record<string, string>,
    scope: RateScope = 'address',
): Response => limitedProblem(verdict, headers, scope);

/** The docs page on API keys, which a cookieless refusal links. */
export const API_KEYS_DOCS_PATH = linkedDocsHref('build/keys-and-limits');

const count = new Intl.NumberFormat('en-GB');

/**
 * The 429 `rate_limited` problem document of an anonymous call with no
 * visitor token (src/lib/proxy/access): rateLimitedProblem's document, whose
 * detail goes on to say where to get a free API key, what one gives
 * (`keyed.limit` calls per window and `keyed.dailyLimit` a day, the
 * account's defaults), and links API_KEYS_DOCS_PATH.
 */
export const cookielessLimitedProblem = (
    verdict: { limit: number; reset: number },
    headers: Record<string, string>,
    keyed: { limit: number; dailyLimit: number },
): Response =>
    limitedProblem(
        verdict,
        headers,
        'address',
        ` A free API key, made from the account menu once signed in, raises the limit to ${count.format(keyed.limit)} per window and ${count.format(keyed.dailyLimit)} calls a day: see ${API_KEYS_DOCS_PATH}.`,
    );

/**
 * A 429 `allowance_exhausted` problem document: a daily count of `limit` API
 * calls is used up, the account's quota, which all its keys share, or the
 * key's own cap (`scope`). `reset` is the seconds to 00:00 UTC, when the
 * count starts over. It is not retryable: a client raises it at once
 * (QuotaExceededError in the SDKs) instead of waiting up to a day, and
 * Retry-After says when the count starts over.
 */
export const dailyQuotaProblem = (
    { limit, reset }: { limit: number; reset: number },
    headers: Record<string, string>,
    scope: 'account' | 'key' = 'account',
): Response =>
    problem({
        status: 429,
        code: 'allowance_exhausted',
        detail:
            scope === 'account'
                ? `This account's daily quota of ${limit} API calls, shared by all its keys, is used up. It resets at 00:00 UTC, in ${reset}s.`
                : `This API key's daily cap of ${limit} calls is used up. It resets at 00:00 UTC, in ${reset}s.`,
        retryable: false,
        headers: { ...headers, 'Retry-After': String(reset) },
    });

// Whose daily allowance an anonymous call spent, as anonymousDailyProblem says it.
const ANONYMOUS_DAILY_SCOPES = {
    visitor: "This visitor's daily allowance of",
    cookieless: "This address's daily allowance, for calls without the site's visitor cookie, of",
    address: "This address's daily allowance, shared by everyone calling from it, of",
} as const;

/**
 * The 429 `allowance_exhausted` problem document of an anonymous call over
 * a daily allowance of `limit` calls (src/lib/proxy/access): the visitor's,
 * the address's cookieless one, or the address's ceiling (`scope`). Not
 * retryable, as dailyQuotaProblem's. With `keyed`, while keys are on, the
 * detail goes on to say where to get a free API key and the daily quota one
 * gives (`keyed.dailyLimit`, the account's default), and links
 * API_KEYS_DOCS_PATH.
 */
export const anonymousDailyProblem = (
    { limit, reset }: { limit: number; reset: number },
    headers: Record<string, string>,
    scope: keyof typeof ANONYMOUS_DAILY_SCOPES,
    keyed?: { dailyLimit: number },
): Response =>
    problem({
        status: 429,
        code: 'allowance_exhausted',
        detail: `${ANONYMOUS_DAILY_SCOPES[scope]} ${count.format(limit)} calls without an API key is used up. It resets at 00:00 UTC, in ${reset}s.${
            keyed
                ? ` A free API key, made from the account menu once signed in, gives ${count.format(keyed.dailyLimit)} calls a day: see ${API_KEYS_DOCS_PATH}.`
                : ''
        }`,
        retryable: false,
        headers: { ...headers, 'Retry-After': String(reset) },
    });

/**
 * A 502 `transient_unavailable` problem document for a publishable key the
 * key store could not check (src/lib/proxy/access): its origins are unknown,
 * so the call is not run. Retryable, with Retry-After.
 */
export const keyStoreUnavailableProblem = (): Response =>
    problem({
        status: 502,
        code: 'transient_unavailable',
        detail: 'The API key could not be checked just now. Try again shortly.',
        retryable: true,
        headers: { 'Retry-After': '5' },
    });

/**
 * A 502 `transient_unavailable` problem document: the upstream did not
 * answer. `upstreamStatus` is the status of an upstream that did answer and
 * whose body then failed before the first byte was relayed; the document
 * carries it as `upstream_status`, so a client can tell that the upstream
 * received the call.
 */
export const unreachableProblem = (
    detail: string,
    headers: Record<string, string>,
    upstreamStatus?: number,
): Response =>
    problem({
        status: 502,
        code: 'transient_unavailable',
        detail,
        retryable: true,
        headers,
        extra: upstreamStatus === undefined ? undefined : { upstream_status: upstreamStatus },
    });
