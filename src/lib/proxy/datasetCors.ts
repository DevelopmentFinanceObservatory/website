import { carriesCredential } from './forward.ts';

/**
 * The CORS answers of the retired dataset addresses under /api/datasets
 * (retiredRoutes.ts), so a page's script can read the refusal and its
 * successor. A page on any origin reads them with no key. A call that carries
 * a key is CORS-open only to a page on a DFO origin.
 */

/** The origins whose pages may read these routes cross-origin. */
const DFO_ORIGINS: ReadonlySet<string> = new Set([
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

const isDfoOrigin = (origin: string | null): origin is string =>
    origin !== null && (DFO_ORIGINS.has(origin) || PROTOTYPE_PREVIEW.test(origin));

const READ_METHODS = 'GET';
// What the SDK clients send without a key: X-DFO-Client on every call,
// Accept, If-None-Match on a revalidation, and Content-Type on a body.
const PUBLIC_ALLOWED_HEADERS = 'Accept, Content-Type, If-None-Match, X-DFO-Client';
// The same with a key in Authorization or X-API-Key, offered to DFO origins only.
const ALLOWED_HEADERS =
    'Accept, Authorization, Content-Type, If-None-Match, X-API-Key, X-DFO-Client';
const CREDENTIAL_HEADERS = ['authorization', 'x-api-key'];
// Cloudflare never caches OPTIONS, and every SDK read preflights (X-DFO-Client).
const PREFLIGHT_MAX_AGE = '7200';

const preflight = (origin: string, allowedHeaders: string): Response =>
    new Response(null, {
        status: 204,
        headers: {
            'Access-Control-Allow-Origin': origin,
            'Access-Control-Allow-Methods': READ_METHODS,
            'Access-Control-Allow-Headers': allowedHeaders,
            'Access-Control-Max-Age': PREFLIGHT_MAX_AGE,
            'Cache-Control': 'no-store',
            Vary: 'Origin',
        },
    });

/** Answer an allowed dataset read preflight locally. */
export const datasetReadPreflight = (headers: Headers): Response | null => {
    const origin = headers.get('origin');

    if (origin === null || headers.get('access-control-request-method')?.toUpperCase() !== 'GET') {
        return null;
    }

    if (isDfoOrigin(origin)) {
        return preflight(origin, ALLOWED_HEADERS);
    }

    const asksForCredential = (headers.get('access-control-request-headers') ?? '')
        .split(',')
        .some((name) => CREDENTIAL_HEADERS.includes(name.trim().toLowerCase()));

    return asksForCredential ? null : preflight('*', PUBLIC_ALLOWED_HEADERS);
};

/**
 * The Access-Control-Allow-Origin of a read's answer: `*` for a call with no
 * key, whatever its Origin; the Origin itself for a keyed call from a DFO
 * origin; none for any other keyed call.
 */
export const datasetReadAllowOrigin = (headers: Headers): string | undefined => {
    if (!carriesCredential(headers)) {
        return '*';
    }

    const origin = headers.get('origin');

    return isDfoOrigin(origin) ? origin : undefined;
};
