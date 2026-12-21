/**
 * Bodies that match the strict v2 contract copy, for test doubles that stand in for dfo-apis.
 * Each builder fills the members the contract requires and takes the members a test names.
 */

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

/** A problem reply with the problem media type, no-store, a Retry-After on a 429 or 503, and the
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
        ...(status === 429 || status === 503 ? { 'retry-after': '30' } : {}),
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
    dataset: { id: dataset, href: `/v2/datasets/${dataset}` },
    built_at: '2026-12-18T00:00:00Z',
    rows_sha256: 'ab'.repeat(32),
    coverage: { kind: 'exact', places: 1, from: 2020, to: 2023, series: 1, rows: 4 },
    series: [],
    series_total: 0,
    files: {},
    retention: 'kept',
    ...extra,
});

/**
 * A component reply as an owner's read or write gets it: no-store with no-transform, which every
 * component route allows. A 201 names the component it made in Location.
 */
export const componentJson = (body: unknown, init: ResponseInit = {}): Response => {
    const id = (body as { id?: unknown } | null)?.id;

    return Response.json(body, {
        ...init,
        headers: {
            'cache-control': CACHE.componentWrite,
            ...(init.status === 201 && typeof id === 'string'
                ? { location: `/v2/components/${id}` }
                : {}),
            ...(init.headers as Record<string, string> | undefined),
        },
    });
};

// The Cache-Control dfo-apis sends on a 2xx or 3xx of each route, by method and path.
const ROUTE_CACHE: [method: string, path: RegExp, value: string][] = [
    ['GET', /^\/v2\/datasets\/[^/]+\/versions\/[^/]+(?:\/data)?$/, CACHE.short],
    ['GET', /^\/v2\/datasets\/[^/]+\/options$/, CACHE.short],
    ['GET', /^\/v2\/graph\//, CACHE.short],
    ['GET', /^\/v2\/components\//, CACHE.componentRead],
    ['POST', /^\/v2\/components$/, CACHE.componentWrite],
    ['PATCH', /^\/v2\/components\//, CACHE.componentWrite],
];

/**
 * Fills in the headers dfo-apis sends on every reply of a route, where a double left them out:
 * Cache-Control, Retry-After on a 429 or 503, and a zero Retry-After on a 202. A double that names its own value keeps it.
 * A redirect and a refusal are no-store on every route.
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
        if ((status === 429 || status === 503) && !headers.has('retry-after')) {
            headers.set('retry-after', '30');
        }
        if (status === 202 && !headers.has('retry-after')) headers.set('retry-after', '0');
    } catch {
        // A reply fetch made itself has immutable headers; it is checked as sent.
    }

    return reply;
};

type FetchLike = (input: never, init: never) => Promise<Response>;
type Fetch = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

/** `fetchImpl` answering as dfo-apis does, with the standing headers `apisHeaders` fills in. */
export function apisReplies(fetchImpl: Fetch): Fetch;
export function apisReplies<F extends FetchLike>(fetchImpl: F): F;
export function apisReplies(fetchImpl: FetchLike): FetchLike {
    return async (input: never, init: never) => {
        const request = input as string | URL | Request;
        const url = request instanceof Request ? request.url : String(request);
        const method =
            (init as RequestInit | undefined)?.method ??
            (request instanceof Request ? request.method : 'GET');

        const reply = apisHeaders(method, url, await fetchImpl(input, init));

        // A 201 names what it made in Location: the dataset or component its body names.
        if (reply.status === 201 && !reply.headers.has('location')) {
            const made = (await reply
                .clone()
                .json()
                .catch(() => ({}))) as { id?: unknown };
            const { pathname } = new URL(url, 'https://apis.test');

            if (typeof made.id === 'string')
                reply.headers.set('location', `${pathname}/${made.id}`);
        }

        return reply;
    };
}
