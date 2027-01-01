/**
 * Bodies that match the strict v2 contract copy. Each builder fills the members the contract
 * requires and takes the members a test names.
 */

import { isContractExempt } from './contractReplies.ts';

export type ProblemAction = 'retry' | 'fix' | 'stop';

const defaultAction = (status: number): ProblemAction =>
    status === 429 || status >= 500 ? 'retry' : status === 410 ? 'stop' : 'fix';

export const problemBody = (
    status: number,
    code: string,
    extra: Record<string, unknown> = {},
): Record<string, unknown> => ({
    type: `https://developmentfinance.org/problems/${code}`,
    status,
    code,
    action: defaultAction(status),
    ...extra,
});

export const CACHE = {
    /** CacheNoStore: every problem, job, answer and redirect. */
    noStore: 'no-store',
    /** ComponentCacheNoStore: a component write and its precondition refusals. */
    componentWrite: 'no-store, no-transform',
    /** CacheShort: a version's facts and rows, an options page, a node read. */
    short: 'public, max-age=0, must-revalidate, s-maxage=60',
    /** ComponentReadCache: a stored component read with a strong validator. */
    componentRead: 'public, max-age=60, s-maxage=86400, no-transform',
    /** A share's slot: its card and its rows. */
    revalidated: 'no-cache',
} as const;

export const problemReply = (
    status: number,
    code: string,
    extra: Record<string, unknown> = {},
    headers: Record<string, string> = {},
): Response => {
    const sent = new Headers({
        'content-type': 'application/problem+json',
        'cache-control': CACHE.noStore,
        ...(status === 429 || status >= 500 ? { 'retry-after': '30' } : {}),
        ...(status === 401
            ? { 'www-authenticate': 'Bearer realm="dfo", error="invalid_token"' }
            : {}),
    });

    for (const [name, value] of Object.entries(headers)) sent.set(name, value);

    return new Response(JSON.stringify(problemBody(status, code, extra)), {
        status,
        headers: sent,
    });
};

export const datasetRef = (id: string): { id: string; href: string } => ({
    id,
    href: `/v2/datasets/${id}`,
});

export const versionFacts = ({
    id,
    dataset,
    ...extra
}: {
    id: string;
    dataset: string;
    [member: string]: unknown;
}): Record<string, unknown> => ({
    id,
    dataset: datasetRef(dataset),
    cite_as: `https://developmentfinance.org/v/${id}`,
    built_at: '2026-12-18T00:00:00Z',
    rows_sha256: 'ab'.repeat(32),
    coverage: { kind: 'exact', places: 1, from: 2020, to: 2023, series: 1, rows: 4 },
    series: [],
    series_total: 0,
    files: {},
    retention: 'kept',
    ...extra,
});

/** Its route 10 link is the Content-Location. */
export const storedVersionReply = (facts: Parameters<typeof versionFacts>[0]): Response =>
    Response.json(versionFacts(facts), {
        headers: { 'content-location': `/v2/datasets/${facts.dataset}/versions/${facts.id}` },
    });

/** A job is done unless it is queued or running. */
export const jobBody = ({
    id,
    dataset,
    status,
    ...extra
}: {
    id: string;
    dataset: string;
    status: string;
    [member: string]: unknown;
}): Record<string, unknown> => ({
    id,
    kind: 'build',
    dataset: datasetRef(dataset),
    status,
    done: status !== 'queued' && status !== 'running',
    progress: { rows_written: 0, rows_estimated: null },
    created_at: '2026-12-18T00:00:00Z',
    ...extra,
});

export const COMPONENT_BASE = {
    revision: 1,
    revisions: [{ revision: 1, created_at: '2026-12-17T00:00:00Z' }],
    published: true,
    listed: false,
    created_at: '2026-12-17T00:00:00Z',
};

/**
 * An owner's read or write gets no-store with no-transform, which every component route allows, and
 * a strong validator. A 201 names the component it made in Location.
 */
export const componentJson = (body: unknown, init: ResponseInit = {}): Response => {
    const id = (body as { id?: unknown } | null)?.id;

    return Response.json(body, {
        ...init,
        headers: {
            'cache-control': CACHE.componentWrite,
            etag: '"c0ffee"',
            ...(init.status === 201 && typeof id === 'string'
                ? { location: `/v2/components/${id}` }
                : {}),
            ...(init.headers as Record<string, string> | undefined),
        },
    });
};

const ROUTE_CACHE: [method: string, path: RegExp, value: string][] = [
    ['GET', /^\/v2\/datasets\/[^/]+\/versions\/[^/]+(?:\/data)?$/, CACHE.short],
    ['GET', /^\/v2\/datasets\/[^/]+\/options$/, CACHE.short],
    ['GET', /^\/v2\/graph\//, CACHE.short],
    ['GET', /^\/internal\/presentation\/shares\/[^/]+\/slots\//, CACHE.revalidated],
    ['GET', /^\/v2\/components\//, CACHE.componentRead],
    ['POST', /^\/v2\/components(?:\/[^/]+\/fix)?$/, CACHE.componentWrite],
    ['DELETE', /^\/v2\/components\//, CACHE.componentWrite],
];

/**
 * A redirect and a refusal are no-store on every route. A double names every other header itself,
 * Retry-After and Location among them, so the reply check sees one it forgets.
 */
export const apisHeaders = (method: string, url: string | URL, reply: Response): Response => {
    const { pathname } = new URL(url, 'https://apis.test');
    const { headers, status } = reply;
    const routed =
        status < 300 || status === 304
            ? ROUTE_CACHE.find(([verb, path]) => verb === method && path.test(pathname))?.[2]
            : undefined;

    try {
        if (!headers.has('cache-control')) headers.set('cache-control', routed ?? CACHE.noStore);
    } catch {}

    return reply;
};

type FetchLike = (input: never, init: never) => Promise<Response>;
type Fetch = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

export function apisReplies(fetchImpl: Fetch): Fetch;
export function apisReplies<F extends FetchLike>(fetchImpl: F): F;
export function apisReplies(fetchImpl: FetchLike): FetchLike {
    return async (input: never, init: never) => {
        const request = input as string | URL | Request;
        const url = request instanceof Request ? request.url : String(request);
        const method =
            (init as RequestInit | undefined)?.method ??
            (request instanceof Request ? request.method : 'GET');

        return apisHeaders(method, url, await fetchImpl(input, init));
    };
}

type Body = Record<string, unknown>;

const bodyOf = (value: unknown): Body => (value ?? {}) as Body;

const FACT_SUMMARY = {
    changed: [],
    series: [],
    series_cut: 0,
    window: null,
    unit: null,
    change: null,
    source_refs: null,
    order: null,
    defaults: [],
};

const STORE_BODIES: [path: RegExp, complete: (body: Body) => Body][] = [
    [
        /^\/internal\/presentation\/shares\/[^/]+\/snapshot$/,
        ({ id, revision }) => ({ id, revision: revision ?? 2 }),
    ],
    [
        /^\/internal\/presentation\/shares\/[^/]+$/,
        (body) => ({
            revision: 1,
            title: null,
            payload: null,
            ...body,
            ...(Array.isArray(body.slots) && {
                slots: body.slots.map((slot) => ({ served_since: null, ...bodyOf(slot) })),
            }),
        }),
    ],
    [
        /^\/internal\/presentation\/shares\/[^/]+\/history$/,
        (body) => ({
            next: null,
            ...body,
            ...(Array.isArray(body.served) && {
                served: body.served.map((entry) => ({
                    rendering: null,
                    retention: null,
                    fetchable: true,
                    ...bodyOf(entry),
                })),
            }),
        }),
    ],
    [
        /^\/internal\/presentation\/shares\/[^/]+\/slots\/[^/]+$/,
        (body) => ({
            catalog_version: '1',
            stored_intent: {},
            period_mode: 'fixed',
            period_start: null,
            period_end: null,
            period_grain: null,
            latest_periods: null,
            frame: null,
            freshness: 'current',
            retention: null,
            ...body,
            ...(body.fact_summary !== undefined && {
                fact_summary: { ...FACT_SUMMARY, ...bodyOf(body.fact_summary) },
            }),
        }),
    ],
    [
        /^\/internal\/presentation\/shares\/[^/]+\/slots\/[^/]+\/data$/,
        (body) => ({
            share_id: 'Ab3dEf7h',
            slot: 1,
            mode: 'live',
            freshness: 'current',
            component_id: 'cmp_test0000',
            revision: 1,
            frame: { spec_id: 'spec_test', content_version: 'cv_1' },
            ...body,
        }),
    ],
];

// The share store's own causes, by the code and status /internal names each under.
const STORE_CAUSES: Record<string, [status: number, code: string]> = {
    frame_unavailable: [404, 'not_found'],
    frame_not_served: [404, 'not_found'],
    share_not_found: [404, 'not_found'],
    frame_expired: [410, 'version_expired'],
    snapshot_revoked: [410, 'version_withdrawn'],
    write_token_invalid: [403, 'forbidden'],
    write_token_required: [403, 'forbidden'],
    share_not_convertible: [400, 'request_invalid'],
    version_required: [400, 'request_invalid'],
};

const PROBLEM_MEMBERS = ['title', 'detail', 'params', 'pointer', 'parameter', 'trace_id', 'next'];

/**
 * `code` may be one of the share store's own causes, with its `cause.code` as the frame's reason.
 */
const storeRefusal = (
    status: number,
    { code, retryable, cause, issues, ...named }: Body & { code: string },
    headers: Record<string, string>,
): Response => {
    const reason = typeof cause === 'object' ? bodyOf(cause).code : undefined;
    const stored = STORE_CAUSES[reason === 'revoked' ? 'snapshot_revoked' : code];
    // A frame that may come back is refused as an outage.
    const own: typeof stored =
        stored && (retryable === true || status >= 500) && [400, 404].includes(stored[0])
            ? [503, 'service_unavailable']
            : stored;
    const params = {
        ...bodyOf(named.params),
        ...(reason !== undefined && { frame_reason: reason }),
        ...(issues !== undefined && { share_issues: issues }),
    };

    return problemReply(
        own?.[0] ?? status,
        own?.[1] ?? code,
        {
            ...Object.fromEntries(
                Object.entries(named).filter(([member]) => PROBLEM_MEMBERS.includes(member)),
            ),
            ...(own ? { cause: code } : typeof cause === 'string' ? { cause } : {}),
            ...(typeof retryable === 'boolean' && { action: retryable ? 'retry' : 'stop' }),
            ...(Object.keys(params).length > 0 && { params }),
        },
        headers,
    );
};

const json = async (reply: Response): Promise<Body | null> => {
    const body: unknown = await reply
        .clone()
        .json()
        .catch(() => null);

    return typeof body === 'object' && body !== null && !Array.isArray(body) ? bodyOf(body) : null;
};

/**
 * An answer or a refusal that names only the members its test reads gets the others the contract
 * requires. A reply marked `contractExempt`, and one with no JSON object, goes as it is.
 */
export const storeFetches = (fake: Fetch): { fetch: Fetch; firstPartyFetch: Fetch } => {
    const answer = apisReplies(async (input: string | URL | Request, init?: RequestInit) => {
        const reply = await fake(input, init);
        const { pathname } = new URL(input instanceof Request ? input.url : input);
        const complete = STORE_BODIES.find(([path]) => path.test(pathname))?.[1];
        const body =
            isContractExempt(reply) ||
            !pathname.startsWith('/internal/presentation/') ||
            // Rows may stream, so nothing here reads them.
            !reply.headers.get('content-type')?.includes('json')
                ? null
                : await json(reply);

        if (!body) return reply;

        const headers = Object.fromEntries(reply.headers);

        if (reply.status >= 400) {
            const { code } = body;

            delete headers['content-type'];

            return typeof code === 'string' && !('action' in body)
                ? storeRefusal(reply.status, { ...body, code }, headers)
                : reply;
        }

        return reply.status === 200 && complete
            ? Response.json(complete(body), { headers })
            : reply;
    });

    return { fetch: answer, firstPartyFetch: answer };
};
