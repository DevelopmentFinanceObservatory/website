/**
 * The problem documents the proxy answers with when it refuses a call itself, in the shape of
 * dfo-apis's refusals (/docs/api/conventions, "Problem details"). A client such as the SDK branches
 * on `code`, so a bare status or a body without one reads as a refusal with no cause. The `/v2`
 * gateway answers each in the v2 contract's shape instead (v2ProblemOf). Kept apart from the route
 * so `node --test` can load it.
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

/** The codes with a page at `/codes/<code>`. Any other code's `type` is `about:blank`. */
export const REGISTRY_CODES = [
    'allowance_exhausted',
    'invalid_api_key',
    'request_invalid',
    'not_found',
    'origin_not_allowed',
    'rate_limited',
    'route_removed',
    'transient_unavailable',
] as const;

const registryCodes: ReadonlySet<string> = new Set(REGISTRY_CODES);

type ProblemInit = {
    status: ProblemStatus;
    title?: string;
    code: string;
    detail: string;
    retryable: boolean;
    headers?: Record<string, string>;
    // Members the code defines beyond the common set. They never replace a common member.
    extra?: Record<string, unknown>;
};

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

export const missingProblem = (detail: string): Response =>
    problem({ status: 404, code: 'not_found', detail, retryable: false });

export const notFoundProblem = (path: string): Response =>
    missingProblem(`There is no route ${path}.`);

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

/** For a path segment that would leave its surface once forwarded (`isForwardablePath`). */
export const dotSegmentProblem = (): Response =>
    requestInvalidProblem('A path segment cannot be `.` or `..`, or contain `/` or `\\`.');

export const unauthorizedProblem = (): Response =>
    problem({
        status: 401,
        code: 'unauthorized',
        detail: 'Sign in to make this request.',
        retryable: false,
    });

/**
 * For a key that is unknown, disabled, expired or malformed. No `WWW-Authenticate`, which would
 * send a client looking for OAuth. `headers` are those of a call counted before its key was found
 * invalid.
 */
export const invalidKeyProblem = (headers?: Record<string, string>): Response =>
    problem({
        status: 401,
        code: 'invalid_api_key',
        detail: 'The API key is not valid. Check the key, or leave it off to call without one.',
        retryable: false,
        headers,
    });

export const conflictingKeysProblem = (): Response =>
    problem({
        status: 400,
        code: 'request_invalid',
        detail: 'The Authorization bearer and X-API-Key carry different API keys. Send one key.',
        retryable: false,
        extra: { parameter: 'X-API-Key' },
    });

export const repeatedCredentialProblem = (header: string): Response =>
    problem({
        status: 400,
        code: 'request_invalid',
        detail: `Send one ${header} header.`,
        retryable: false,
        extra: { parameter: header },
    });

export const foreignTokenProblem = (): Response =>
    problem({
        status: 401,
        code: 'unauthorized',
        detail: 'The Authorization bearer is not an API key. Send a key that starts with dfo_k_, or leave it off to call without one.',
        retryable: false,
    });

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

export type RateScope = 'visitor' | 'address' | 'account';

export const rateLimitedProblem = (
    verdict: { limit: number; reset: number },
    headers: Record<string, string>,
    scope: RateScope = 'address',
): Response => limitedProblem(verdict, headers, scope);

export const API_KEYS_DOCS_PATH = linkedDocsHref('build/keys-and-limits');

const count = new Intl.NumberFormat('en-GB');

/** Says where to get a free API key and what one gives. */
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
 * `scope` is the account's quota, which all its keys share, or the key's cap. `reset` is the
 * seconds to 00:00 UTC. Not retryable, so a client raises it at once instead of waiting up to a
 * day, and Retry-After says when the count starts over.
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

const ANONYMOUS_DAILY_SCOPES = {
    visitor: "This visitor's daily allowance of",
    cookieless: "This address's daily allowance, for calls without the site's visitor cookie, of",
    address: "This address's daily allowance, shared by everyone calling from it, of",
} as const;

/** Not retryable, as dailyQuotaProblem. Pass `keyed` only while keys are on. */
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
 * A 502 `transient_unavailable`. `upstreamStatus` is the status of an upstream that answered and
 * whose body then failed before its first byte was relayed, so a client can tell that the upstream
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
 * For a refusal whose body did not arrive whole in time: `upstreamStatus` with a problem document
 * of the proxy's. A 4xx with no title in TITLES keeps its status, and any other status with none
 * goes out as a 502.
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

export type V2Action = 'retry' | 'fix' | 'stop';

/** As in the v2 contract's problem registry, which renames two of the codes. */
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
 * `invalid_token` is for a credential that fails a check or is missing where one is needed, and
 * `insufficient_scope`, with the scope the call needs, for a guest or a caller without a token.
 */
export const v2Challenge = (
    challenge:
        | { error: 'invalid_token' }
        | { error: 'insufficient_scope'; scope: 'builds' | 'components' },
): string =>
    challenge.error === 'invalid_token'
        ? 'Bearer realm="dfo", error="invalid_token"'
        : `Bearer realm="dfo", error="insufficient_scope", scope="${challenge.scope}"`;

export const V2_TYPE_BASE = 'https://developmentfinance.org/codes/';

// As dfo-apis's, for a `retry` problem with no Retry-After.
const V2_DEFAULT_RETRY_AFTER = 1;

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * A problem document the proxy made, in the shape of dfo-apis's `/v2` problems. `upstream_status`
 * and any other member the v2 Problem schema lacks go. A 401 gets the `invalid_token` challenge
 * when the answer names none. A code the v2 registry lacks keeps its name, and its action is
 * `retry` where a retry can outlive it (refusalRetryable), else `stop`. An answer that is not a
 * problem document goes out unchanged.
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

    // The contract's problems are always no-store, and a retry problem needs Retry-After.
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

export const v2NotFoundProblem = (path: string): Promise<Response> =>
    v2ProblemOf(notFoundProblem(path));

export const v2DotSegmentProblem = (): Promise<Response> => v2ProblemOf(dotSegmentProblem());
