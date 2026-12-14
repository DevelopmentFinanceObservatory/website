/**
 * The CORS answers the platform proxy makes itself (src/lib/proxy/forward and
 * src/lib/proxy/datasetReads), kept apart so `node --test` can load them.
 *
 * Two kinds of page read the proxy cross-origin. A page on a DFO origin
 * (DFO_ORIGINS) reads the Datasets API's read routes (./datasetReads), and
 * dfo-apis answers its own CORS on the Graph and Presentation routes. A page
 * on any other, foreign, origin (isForeignOrigin) reads the API with a
 * publishable key (`dfo_p_…`) whose owner listed that origin
 * (src/lib/apiKeys/origins):
 *
 *   preflight from a foreign origin naming Authorization or X-API-Key in
 *   Access-Control-Request-Headers, for a method in KEYED_METHODS
 *                               204, echoing the Origin (keyedPreflight),
 *                               for KEYED_METHODS and KEYED_ALLOWED_HEADERS
 *   any other preflight, a DFO or site origin's included
 *                               answered as before: forwarded, or a DFO read
 *   a call with a publishable key, from an allowed origin, and any refusal
 *   of a call with a publishable key that came with an Origin
 *                               the Origin echoed, with KEYED_EXPOSED_HEADERS
 *                               (applyKeyedCors); the upstream's own
 *                               Access-Control-* headers are dropped
 *   any other call from a foreign page (isForeignPage) with Authorization
 *   or X-API-Key                refused, or with keys off its upstream's
 *                               Access-Control-* headers dropped
 *                               (src/lib/proxy/access, ./forward)
 *
 * A preflight carries no key, so the first rule cannot know whose page asks.
 * It offers only what a publishable key's calls need: reads and POSTs, with
 * no write token, so no page elsewhere can preflight a write. A call that
 * then carries no publishable key listing its origin gets no
 * Access-Control-Allow-Origin, and the page cannot read it. Only a preflight
 * for a key header is answered, so a keyless page elsewhere gains no POST it
 * could not make before. No answer allows credentials: the key travels in a
 * header, never in a cookie. Every keyed answer is `private, no-store`
 * (cacheForCaller in ./forward), so the echoed origin never reaches a shared
 * cache.
 */
/** The origins whose pages may read these routes cross-origin. */
export const DFO_ORIGINS: ReadonlySet<string> = new Set([
    'https://developmentfinance.org',
    'https://www.developmentfinance.org',
    'https://preview.developmentfinance.org',
    // The prototypes' local dev server and `pnpm preview` (wrangler dev).
    'http://localhost:3000',
    'http://localhost:8787',
]);

// The dfo-prototypes Worker on the account's workers.dev subdomain: the
// Worker itself, and each preview version or alias (pr-<number>), which
// Cloudflare names `<prefix>-dfo-prototypes` (.github/workflows/deploy-prototypes.yml).
const PROTOTYPE_PREVIEW = /^https:\/\/(?:[a-z0-9-]+-)?dfo-prototypes\.one-org\.workers\.dev$/;

export const isDfoOrigin = (origin: string | null): origin is string =>
    origin !== null && (DFO_ORIGINS.has(origin) || PROTOTYPE_PREVIEW.test(origin));

/**
 * This deployment's own origins, read from its configuration and never from
 * a request header: BETTER_AUTH_URL, the public URL each environment is
 * served on (dfo-infra sets it to the stack's website_url), and the LAN
 * hosts DEV_ORIGINS names for local development, on port 3000 as the auth
 * config trusts them (src/lib/auth/auth.ts).
 */
export const siteOrigins = (env: Record<string, string | undefined> = process.env): Set<string> => {
    const origins = new Set<string>();
    const base = env.BETTER_AUTH_URL?.trim();

    if (base && URL.canParse(base)) {
        origins.add(new URL(base).origin);
    }

    for (const host of (env.DEV_ORIGINS ?? '').split(',')) {
        if (host.trim()) {
            origins.add(`http://${host.trim()}:3000`);
        }
    }

    return origins;
};

/**
 * Whether a call names a foreign origin: an Origin that is neither a DFO
 * origin nor one of this deployment's own (siteOrigins). A call with no
 * Origin is not. Only the Origin header is read: a host header the caller
 * sends never makes an origin the site's.
 */
export const isForeignOrigin = (headers: Headers): boolean => {
    const origin = headers.get('origin');

    return origin !== null && !isDfoOrigin(origin) && !siteOrigins().has(origin);
};

/**
 * Whether a call is a browser page's call from a foreign origin: it names a
 * foreign origin (isForeignOrigin) and carries Sec-Fetch-Mode, which every
 * current browser sets on every request and a page cannot remove. A call
 * with an Origin and no Sec-Fetch-Mode is taken as a server's, such as one
 * that forwards a browser's Origin, and is judged as any server call is.
 */
export const isForeignPage = (headers: Headers): boolean =>
    headers.has('sec-fetch-mode') && isForeignOrigin(headers);

/** Whether a call carries Authorization or X-API-Key, whatever its value. */
export const carriesKeyHeader = (headers: Headers): boolean =>
    headers.has('authorization') || headers.has('x-api-key');

/** How long a browser may keep a preflight answer, in seconds. Cloudflare never caches OPTIONS. */
export const PREFLIGHT_MAX_AGE = '7200';

/** The methods a page with a publishable key may call: reads and POSTs, no writes. */
export const KEYED_METHODS = ['GET', 'HEAD', 'POST'] as const;

/**
 * The headers a page with a publishable key may send: the key, the SDK's
 * X-DFO-Client, Accept, Content-Type on a body and If-None-Match on a
 * revalidation. The Presentation API's write token is not among them.
 */
export const KEYED_ALLOWED_HEADERS =
    'Accept, Authorization, Content-Type, If-None-Match, X-API-Key, X-DFO-Client';

const KEYED_ALLOWED_SET: ReadonlySet<string> = new Set(
    KEYED_ALLOWED_HEADERS.split(', ').map((name) => name.toLowerCase()),
);

/**
 * The response headers a page with a publishable key may read: what the SDK
 * reads (deprecation notices, warnings, the trace id, the content version,
 * the rate headers, ETag, Retry-After and Location) and the Datasets API's
 * file name and freshness.
 */
export const KEYED_EXPOSED_HEADERS = [
    'Content-Disposition',
    'Deprecation',
    'ETag',
    'Location',
    'Retry-After',
    'Sunset',
    'X-DFO-Content-Version',
    'X-DFO-Freshness',
    'X-DFO-Trace-Id',
    'X-DFO-Warning',
    'X-RateLimit-Limit',
    'X-RateLimit-Remaining',
    'X-RateLimit-Reset',
].join(', ');

const KEY_HEADERS = new Set(['authorization', 'x-api-key']);
const KEYED_METHOD_SET: ReadonlySet<string> = new Set(KEYED_METHODS);

/** A 204 preflight answer for `origin`. */
export const preflightAnswer = ({
    origin,
    methods,
    headers,
    vary,
}: {
    origin: string;
    methods: string;
    headers: string;
    vary: string;
}): Response =>
    new Response(null, {
        status: 204,
        headers: {
            'Access-Control-Allow-Origin': origin,
            'Access-Control-Allow-Methods': methods,
            'Access-Control-Allow-Headers': headers,
            'Access-Control-Max-Age': PREFLIGHT_MAX_AGE,
            'Cache-Control': 'no-store',
            Vary: vary,
        },
    });

/** Whether `headers` are a CORS preflight's: Origin and Access-Control-Request-Method. */
export const isPreflightRequest = (method: string, headers: Headers): boolean =>
    method === 'OPTIONS' && headers.has('origin') && headers.has('access-control-request-method');

// The header names a preflight's Access-Control-Request-Headers asks for, lower-cased.
const requestedHeaders = (headers: Headers): string[] =>
    (headers.get('access-control-request-headers') ?? '')
        .split(',')
        .map((name) => name.trim().toLowerCase())
        .filter(Boolean);

/**
 * The 204 answer to a preflight for a call with a key from a foreign origin,
 * or undefined when `headers` are not such a preflight's: a DFO or site
 * origin, whose preflight goes on as before, no key header asked for, a
 * header outside KEYED_ALLOWED_HEADERS asked for, or a method outside
 * KEYED_METHODS.
 */
export const keyedPreflight = (method: string, headers: Headers): Response | undefined => {
    const origin = headers.get('origin');
    const asked = headers.get('access-control-request-method')?.toUpperCase();
    const named = requestedHeaders(headers);

    if (
        !isPreflightRequest(method, headers) ||
        origin === null ||
        !isForeignOrigin(headers) ||
        asked === undefined ||
        !KEYED_METHOD_SET.has(asked) ||
        !named.some((name) => KEY_HEADERS.has(name)) ||
        !named.every((name) => KEYED_ALLOWED_SET.has(name))
    ) {
        return undefined;
    }

    return preflightAnswer({
        origin,
        methods: KEYED_METHODS.join(', '),
        headers: KEYED_ALLOWED_HEADERS,
        vary: 'Origin, Access-Control-Request-Headers',
    });
};

/**
 * Label `headers`, the answer to a call with a publishable key, for `origin`:
 * the upstream's Access-Control-* headers dropped, the origin echoed, the
 * KEYED_EXPOSED_HEADERS exposed, and Origin added to Vary.
 */
export const applyKeyedCors = (headers: Headers, origin: string): void => {
    dropCors(headers);
    headers.set('Access-Control-Allow-Origin', origin);
    headers.set('Access-Control-Expose-Headers', KEYED_EXPOSED_HEADERS);

    const vary = (headers.get('vary') ?? '').split(',').map((name) => name.trim().toLowerCase());

    if (!vary.includes('origin') && !vary.includes('*')) {
        headers.append('Vary', 'Origin');
    }
};

/** Delete the Access-Control-* headers of `headers`. */
export const dropCors = (headers: Headers): void => {
    // Copied first, since deleting while iterating skips entries.
    for (const name of [...headers.keys()]) {
        if (name.startsWith('access-control-')) {
            headers.delete(name);
        }
    }
};

/** `answer` with applyKeyedCors for `origin`. */
export const withKeyedCors = (answer: Response, origin: string): Response => {
    const headers = new Headers(answer.headers);

    applyKeyedCors(headers, origin);

    return new Response(answer.body, {
        status: answer.status,
        statusText: answer.statusText,
        headers,
    });
};
