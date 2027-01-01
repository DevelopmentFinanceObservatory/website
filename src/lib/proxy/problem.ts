/**
 * The problem documents the proxy answers with when it refuses a call
 * itself: a route it does not have (404), a spent allowance (429), an
 * upstream it cannot reach (502, 503), a bad API key (401). They are in
 * the shape dfo-apis uses for its own refusals (the docs page
 * /docs/api/conventions, "Problem details"): `application/problem+json` with the registry `code`, a
 * `trace_id` repeated in the `x-dfo-trace-id` header, and `retryable`. A
 * client such as the SDK branches on `code`, so a bare status or a body
 * without one reads as a refusal with no cause. The `/v2` gateway answers
 * each in the v2 contract's shape instead (v2ProblemOf): `action` in place
 * of `retryable`, and no member the v2 Problem schema lacks. Kept apart from
 * the route so `node --test` can load it.
 */
import { linkedDocsHref } from '../docs/nav.ts';
import { refusalRetryable } from '../search/refusalRetryable.ts';

export const TITLES = {
    400: 'Bad Request',
    401: 'Unauthorized',
    403: 'Forbidden',
    404: 'Not Found',
    405: 'Method Not Allowed',
    409: 'Conflict',
    410: 'Gone',
    413: 'Content Too Large',
    415: 'Unsupported Media Type',
    422: 'Unprocessable Content',
    429: 'Too Many Requests',
    500: 'Internal Server Error',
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
    'rate_limited',
    'route_removed',
    'transient_unavailable',
] as const;

const registryCodes: ReadonlySet<string> = new Set(REGISTRY_CODES);

type ProblemInit = {
    status: ProblemStatus;
    /** The status's own title when absent. */
    title?: string;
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
    title = TITLES[status],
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
            title,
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

/** A 400 `request_invalid` problem document: two different keys on one call. */
export const conflictingKeysProblem = (): Response =>
    problem({
        status: 400,
        code: 'request_invalid',
        detail: 'The Authorization bearer and X-API-Key carry different API keys. Send one key.',
        retryable: false,
        extra: { parameter: 'X-API-Key' },
    });

/** A 400 `request_invalid` problem document: `header` was sent more than once. */
export const repeatedCredentialProblem = (header: string): Response =>
    problem({
        status: 400,
        code: 'request_invalid',
        detail: `Send one ${header} header.`,
        retryable: false,
        extra: { parameter: header },
    });

/** A 401 `unauthorized` problem document: the bearer token is not an API key. */
export const foreignTokenProblem = (): Response =>
    problem({
        status: 401,
        code: 'unauthorized',
        detail: 'The Authorization bearer is not an API key. Send a key that starts with dfo_k_, or leave it off to call without one.',
        retryable: false,
    });

/** A 503 `service_unavailable` problem document: the API key could not be checked. */
export const uncheckedKeyProblem = (): Response =>
    problem({
        status: 503,
        code: 'service_unavailable',
        detail: 'The API key could not be checked. Try again shortly.',
        retryable: true,
    });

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

/**
 * `upstreamStatus` with a problem document of the proxy's own, for a refusal
 * whose body did not arrive whole in time. Its status says whether it is worth
 * a retry (refusalRetryable). A 4xx with no title in TITLES keeps its status;
 * any other status with none goes out as unreachableProblem's 502.
 */
export const unreadRefusalProblem = (
    detail: string,
    headers: Record<string, string>,
    upstreamStatus: number,
): Response =>
    upstreamStatus in TITLES || (upstreamStatus >= 400 && upstreamStatus < 500)
        ? problem({
              status: upstreamStatus as ProblemStatus,
              title: TITLES[upstreamStatus as ProblemStatus] ?? 'Request Refused',
              code: 'transient_unavailable',
              detail,
              retryable: refusalRetryable(null, upstreamStatus),
              headers,
              extra: { upstream_status: upstreamStatus },
          })
        : unreachableProblem(detail, headers, upstreamStatus);

/** What a `/v2` problem asks of the client (the contract's `Action`). */
export type V2Action = 'retry' | 'fix' | 'stop';

/**
 * The `/v2` code and action of each code the proxy refuses with, as the v2
 * contract's problem registry lists them. Three proxy codes take the v2 name
 * of the same refusal: `transient_unavailable` is `upstream_error`,
 * `service_unavailable` is `upstream_unavailable` and `unauthorized` is
 * `unauthenticated`.
 */
const V2_CODES: Record<string, { code: string; action: V2Action }> = {
    allowance_exhausted: { code: 'allowance_exhausted', action: 'retry' },
    invalid_api_key: { code: 'invalid_api_key', action: 'fix' },
    not_found: { code: 'not_found', action: 'stop' },
    rate_limited: { code: 'rate_limited', action: 'retry' },
    request_invalid: { code: 'request_invalid', action: 'fix' },
    unsupported_media_type: { code: 'unsupported_media_type', action: 'fix' },
    transient_unavailable: { code: 'upstream_error', action: 'retry' },
    service_unavailable: { code: 'upstream_unavailable', action: 'retry' },
    unauthorized: { code: 'unauthenticated', action: 'fix' },
};

/**
 * The Bearer challenge of a `/v2` 401, as the contract's `WWW-Authenticate`
 * header gives it: `invalid_token` for a credential that fails a check or
 * is missing where one is needed, and `insufficient_scope` with the scope
 * the call needs (`components` on a component write) for a guest or a
 * caller without a token.
 */
export const v2Challenge = (
    challenge:
        | { error: 'invalid_token' }
        | { error: 'insufficient_scope'; scope: 'builds' | 'components' },
): string =>
    challenge.error === 'invalid_token'
        ? 'Bearer realm="dfo", error="invalid_token"'
        : `Bearer realm="dfo", error="insufficient_scope", scope="${challenge.scope}"`;

/** Where a `/v2` problem's `type` points, as dfo-apis writes it. */
export const V2_TYPE_BASE = 'https://developmentfinance.org/codes/';

// The wait a `retry` problem with no Retry-After names, as dfo-apis's.
const V2_DEFAULT_RETRY_AFTER = 1;

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * `answer`, a problem document the proxy made, in the shape dfo-apis gives
 * its own `/v2` problems: `type` under V2_TYPE_BASE and a `title` from the
 * code, the v2 code with its `action` in place of `retryable`, and, on a
 * `retry` problem, `retry_after` from Retry-After (1 without one).
 * `detail`, `pointer`, `parameter` and `trace_id` stay; `upstream_status` and any other
 * member the v2 Problem schema lacks go. Status stays as it is, and so do
 * the headers, except `Cache-Control: no-store` and, on a `retry` problem, a
 * `Retry-After` the answer lacks, and on a 401 the `invalid_token` challenge
 * (v2Challenge) when the answer names none, so every 401 carries
 * `WWW-Authenticate`. A code the v2 registry has no entry for keeps its code,
 * and its action is `retry` where a retry can outlive it (refusalRetryable),
 * else `stop`. An answer that is not a problem document goes out unchanged.
 */
export const v2ProblemOf = async (answer: Response): Promise<Response> => {
    if (!/^application\/problem\+json\b/i.test(answer.headers.get('content-type') ?? '')) {
        return answer;
    }

    const body: unknown = await answer.json().catch(() => null);

    if (!isRecord(body) || typeof body.code !== 'string') {
        return answer;
    }

    const { code, action } = V2_CODES[body.code] ?? {
        code: body.code,
        action: refusalRetryable(body, answer.status) ? 'retry' : 'stop',
    };
    const retryAfter = Number.parseInt(answer.headers.get('retry-after') ?? '', 10);
    const v2 = {
        type: `${V2_TYPE_BASE}${code}`,
        title: code.replaceAll('_', ' ').replace(/^./, (first) => first.toUpperCase()),
        status: answer.status,
        ...(typeof body.detail === 'string' && { detail: body.detail }),
        code,
        action,
        ...(action === 'retry' && {
            retry_after: retryAfter >= 0 ? retryAfter : V2_DEFAULT_RETRY_AFTER,
        }),
        ...(typeof body.pointer === 'string' && { pointer: body.pointer }),
        ...(typeof body.parameter === 'string' && { parameter: body.parameter }),
        ...(typeof body.trace_id === 'string' && { trace_id: body.trace_id }),
    };

    // The contract's problems are always no-store, and a retry problem names
    // its wait in Retry-After as well as in `retry_after`.
    const headers = new Headers(answer.headers);

    headers.set('Cache-Control', 'no-store');

    if (action === 'retry' && !headers.has('Retry-After')) {
        headers.set('Retry-After', String(v2.retry_after));
    }

    if (answer.status === 401 && !headers.has('WWW-Authenticate')) {
        headers.set('WWW-Authenticate', v2Challenge({ error: 'invalid_token' }));
    }

    return new Response(JSON.stringify(v2), {
        status: answer.status,
        statusText: answer.statusText,
        headers,
    });
};

/** notFoundProblem in the `/v2` problem shape. */
export const v2NotFoundProblem = (path: string): Promise<Response> =>
    v2ProblemOf(notFoundProblem(path));

/** dotSegmentProblem in the `/v2` problem shape. */
export const v2DotSegmentProblem = (): Promise<Response> => v2ProblemOf(dotSegmentProblem());
