import { carriesCredential } from './forward.ts';

/**
 * The CORS answers of the retired dataset addresses under /api/datasets, so a page's script can
 * read the refusal and its successor. A call that has a key is CORS-open only to a page on a DFO
 * origin.
 */

const DFO_ORIGINS: ReadonlySet<string> = new Set([
    'https://developmentfinance.org',
    'https://www.developmentfinance.org',
    'https://preview.developmentfinance.org',
    // The prototypes' local dev server and `pnpm preview` (wrangler dev).
    'http://localhost:3000',
    'http://localhost:8787',
]);

// The dfo-prototypes Worker and its previews, which Cloudflare names `<prefix>-dfo-prototypes`.
const PROTOTYPE_PREVIEW = /^https:\/\/(?:[a-z0-9-]+-)?dfo-prototypes\.one-org\.workers\.dev$/;

const isDfoOrigin = (origin: string | null): origin is string =>
    origin !== null && (DFO_ORIGINS.has(origin) || PROTOTYPE_PREVIEW.test(origin));

const READ_METHODS = 'GET';
const PUBLIC_ALLOWED_HEADERS = 'Accept, Content-Type, If-None-Match, X-DFO-Client';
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

/** `*` without a key, the Origin for a keyed call from a DFO origin, and none otherwise. */
export const datasetReadAllowOrigin = (headers: Headers): string | undefined => {
    if (!carriesCredential(headers)) {
        return '*';
    }

    const origin = headers.get('origin');

    return isDfoOrigin(origin) ? origin : undefined;
};
