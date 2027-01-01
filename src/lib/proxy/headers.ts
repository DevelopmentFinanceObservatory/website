/**
 * Which headers cross the platform proxy.
 *
 * - `x-dfo-client` is a label the caller chooses, good for counting usage and for nothing else: it
 *   takes no part in trust, auth or rate limits.
 * - `mcp-*` is matched by prefix, so a protocol header added later needs no change here.
 * - Of the response's `x-dfo-*` headers only the documented public ones go back. The rest name
 *   internal identity (x-dfo-service-token, x-dfo-caller, x-dfo-write-token).
 * - `cache-control` goes back because forward.ts's default `no-cache` would weaken the `no-store`
 *   on a redirect to a signed URL.
 * - fetch decodes an encoded body, so its content-length is dropped and its strong ETag goes back
 *   weak.
 */
const REQUEST_PREFIXES = ['mcp-'];
const RESPONSE_PREFIXES = ['mcp-'];

// Everything else (cookies, the site's Basic auth, hop-by-hop) stays here.
const REQUEST_HEADERS = ['content-type', 'accept', 'user-agent'];
const CLIENT_HEADER = 'x-dfo-client';
// The APIs' cap on a logged caller-supplied string (dfo_platform/caller.py).
const MAX_CLIENT_LABEL_LENGTH = 256;
// What Python's str.isprintable() rejects, bar the plain space.
const NON_PRINTABLE = /[\p{C}\p{Zl}\p{Zp}]|(?! )\p{Zs}/gu;

const RESPONSE_HEADERS = [
    'content-type',
    'content-disposition',
    'content-length',
    'location',
    'cache-control',
    'retry-after',
    'www-authenticate',
    'server-timing',
    'x-dfo-trace-id',
    'x-dfo-commit',
    'allow',
];

export type HeaderPass = { request: readonly string[]; response: readonly string[] };

/**
 * For a conditional, cross-origin read. dfo-apis answers CORS itself, its preflight included, so
 * the proxy forwards the caller's Origin and Access-Control-Request-* headers and passes back the
 * Access-Control-* headers and the Vary.
 */
export const CONDITIONAL_CORS_HEADERS: HeaderPass = {
    request: [
        'if-none-match',
        'origin',
        'access-control-request-method',
        'access-control-request-headers',
    ],
    response: [
        'etag',
        'vary',
        'access-control-allow-origin',
        'access-control-allow-methods',
        'access-control-allow-headers',
        'access-control-expose-headers',
        'access-control-max-age',
    ],
};

/** Retired paths that any origin could read, so their retirement answers have CORS headers. */
export const PUBLIC_GRAPH_PATHS: ReadonlySet<string> = new Set(['/variables', '/variables/table']);

/** x-dfo-turn-index is the index of a stream's turn, which the page keys its transcript on. */
export const STUDIO_HEADERS: HeaderPass = {
    request: [],
    response: ['x-dfo-turn-index'],
};

export const V2_READ_CORS: Readonly<Record<string, string>> = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Expose-Headers': 'Retry-After, X-DFO-Trace-Id',
};

export const pick = (source: Headers, names: readonly string[], into: Headers): void => {
    for (const name of names) {
        const value = source.get(name);

        if (value) {
            into.set(name, value);
        }
    }
};

const pickWithPrefixes = (
    source: Headers,
    names: readonly string[],
    prefixes: readonly string[],
    into: Headers,
): void => {
    pick(source, names, into);

    // Headers yields lower-case names, so the prefix match is case-insensitive.
    for (const [name, value] of source) {
        if (prefixes.some((prefix) => name.startsWith(prefix))) {
            into.set(name, value);
        }
    }
};

/** Cleaned as the APIs clean it. Empty when the header is absent or blank after cleaning. */
export const clientLabel = (source: Headers): string => {
    const printable = (source.get(CLIENT_HEADER) ?? '').replace(NON_PRINTABLE, '').trim();

    return [...printable].slice(0, MAX_CLIENT_LABEL_LENGTH).join('');
};

// dfo-apis's _CLIENT_FORMAT: `<name>/<version>`, with an optional `(runtime)`.
const CLIENT_FORMAT = /^([^/\s()]+\/[^\s()]+)(?: \([^()]+\))?$/u;

/**
 * The `<name>/<version>` product token, as dfo-apis reads it, or null when the header has another
 * shape. The request log and the gateway's delivery log both read the client through this parser.
 */
export const clientToken = (headers: Headers): string | null =>
    CLIENT_FORMAT.exec(clientLabel(headers))?.[1] ?? null;

export const upstreamRequestHeaders = (
    source: Headers,
    into: Headers = new Headers(),
    extra: readonly string[] = [],
): Headers => {
    pickWithPrefixes(source, [...REQUEST_HEADERS, ...extra], REQUEST_PREFIXES, into);

    const label = clientLabel(source);

    if (label) {
        into.set(CLIENT_HEADER, label);
    }

    return into;
};

// fetch decodes the body but keeps the headers, so content-length counts the encoded bytes.
export const dropEncodedLength = (source: Headers, into: Headers): void => {
    if (source.has('content-encoding')) {
        into.delete('content-length');
    }
};

// A strong ETag names exact bytes, and the body reaches the client decoded.
const weakenEncodedEtag = (source: Headers, into: Headers): void => {
    const etag = into.get('etag');

    if (source.has('content-encoding') && etag && !etag.startsWith('W/')) {
        into.set('etag', `W/${etag}`);
    }
};

export const clientResponseHeaders = (
    source: Headers,
    into: Headers = new Headers(),
    extra: readonly string[] = [],
): Headers => {
    pickWithPrefixes(source, [...RESPONSE_HEADERS, ...extra], RESPONSE_PREFIXES, into);
    dropEncodedLength(source, into);
    weakenEncodedEtag(source, into);

    return into;
};
