/**
 * Bodies that match the strict v2 contract copy, for test doubles that stand in for dfo-apis.
 * Each builder fills the members the contract requires and takes the members a test names.
 */

import { contractExempt } from './contractReplies.ts';

export type ProblemAction = 'retry' | 'fix' | 'stop';

/** The action dfo-apis pairs with a status when the test does not name one. */
const defaultAction = (status: number): ProblemAction =>
    status === 429 || status >= 500 ? 'retry' : status === 410 ? 'stop' : 'fix';

/** An RFC 9457 problem body as dfo-apis writes it. */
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

/** The Cache-Control values dfo-apis sends, by the header the contract names. */
export const CACHE = {
    /** CacheNoStore: every problem, job, answer and redirect. */
    noStore: 'no-store',
    /** ComponentCacheNoStore: a component write and its precondition refusals. */
    componentWrite: 'no-store, no-transform',
    /** CacheShort: a version's facts and rows, an options page, a node read. */
    short: 'public, max-age=0, must-revalidate, s-maxage=60',
    /** ComponentReadCache: a stored component read with a strong validator. */
    componentRead: 'public, max-age=60, s-maxage=86400, no-transform',
} as const;

/** A problem reply with the problem media type, no-store, a Retry-After on a 429 or 5xx, and the
 *  Bearer challenge on a 401. */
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

/** A dataset as an answer names it. */
export const datasetRef = (id: string): { id: string; href: string } => ({
    id,
    href: `/v2/datasets/${id}`,
});

/** A version's facts, the body of route 8's 200 and of route 10. */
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

/** Route 8's 200: the facts of a version already stored, whose route 10 link is its
 *  Content-Location. */
export const storedVersionReply = (facts: Parameters<typeof versionFacts>[0]): Response =>
    Response.json(versionFacts(facts), {
        headers: { 'content-location': `/v2/datasets/${facts.dataset}/versions/${facts.id}` },
    });

/** A build job, the body of route 8's 202 and of a job read. A job is done unless it is queued or
 *  running. */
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

/** The members every component carries but its `id` and `kind`, at its first revision. */
export const COMPONENT_BASE = {
    revision: 1,
    revisions: [{ revision: 1, created_at: '2026-12-17T00:00:00Z' }],
    published: true,
    listed: false,
    created_at: '2026-12-17T00:00:00Z',
};

/**
 * A component reply as an owner's read or write gets it: no-store with no-transform, which every
 * component route allows, and a strong validator. A 201 names the component it made in Location.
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

/** `componentJson` of a page with a `share_code`, which the pinned contract does not declare. */
export const codedPageJson = (
    body: Record<string, unknown> & { share_code: string },
    init?: ResponseInit,
): Response => contractExempt(componentJson(body, init), 'the pinned contract predates share_code');

// The Cache-Control dfo-apis sends on a 2xx or 3xx of each route, by method and path.
const ROUTE_CACHE: [method: string, path: RegExp, value: string][] = [
    ['GET', /^\/v2\/datasets\/[^/]+\/versions\/[^/]+(?:\/data)?$/, CACHE.short],
    ['GET', /^\/v2\/datasets\/[^/]+\/options$/, CACHE.short],
    ['GET', /^\/v2\/graph\//, CACHE.short],
    ['GET', /^\/v2\/components\//, CACHE.componentRead],
    ['POST', /^\/v2\/components(?:\/[^/]+\/fix)?$/, CACHE.componentWrite],
    ['DELETE', /^\/v2\/components\//, CACHE.componentWrite],
];

/**
 * Fills in the Cache-Control dfo-apis sends on every reply of a route, where a double left it out.
 * A redirect and a refusal are no-store on every route. A double names every other header itself,
 * Retry-After and Location among them, so the reply check sees one it forgets.
 */
export const apisHeaders = (method: string, url: string | URL, reply: Response): Response => {
    const { pathname } = new URL(url, 'https://apis.test');
    const { headers, status } = reply;
    const routed =
        status < 300
            ? ROUTE_CACHE.find(([verb, path]) => verb === method && path.test(pathname))?.[2]
            : undefined;

    try {
        if (!headers.has('cache-control')) headers.set('cache-control', routed ?? CACHE.noStore);
    } catch {
        // A reply fetch made itself has immutable headers; it is checked as sent.
    }

    return reply;
};

type FetchLike = (input: never, init: never) => Promise<Response>;
type Fetch = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

/** `fetchImpl` answering as dfo-apis does, with the Cache-Control `apisHeaders` fills in. */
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
