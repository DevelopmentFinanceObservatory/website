/**
 * Which headers cross the platform proxy (src/lib/proxy/forward).
 *
 * A request carries its content headers, the caller's user-agent (the API
 * logs it to tell client families apart), the SDK clients' x-dfo-client label
 * (cleaned by clientLabel below, so the API's request log can name the client
 * of production traffic) and every `mcp-*` header (the MCP transport defines
 * mcp-method, mcp-name, mcp-session-id and mcp-protocol-version, and
 * validates the first two against the body). x-dfo-client is a label the
 * caller chooses, good for counting usage and for nothing else: it takes no
 * part in trust, auth or rate limits. A
 * response carries its content headers, allow (the methods of a 405),
 * location (a redirect, as the Datasets API's file links answer),
 * cache-control (the `no-store` on such a redirect to a signed URL, which
 * forward.ts's default `no-cache` would weaken), retry-after (on a busy
 * refusal), www-authenticate, server-timing, every `mcp-*` header, and the
 * two `x-dfo-*` headers the APIs document as public (x-dfo-trace-id and
 * x-dfo-commit, in the docs corpus's dfo-apis/conventions.md). The rest of
 * `x-dfo-*` names internal identity (x-dfo-principal, x-dfo-caller,
 * x-dfo-write-token), so it stays here, bar the slot data's freshness headers
 * PRESENTATION_HEADERS carries. The content-length is left behind
 * when the upstream encoded the body, since fetch has decoded it by then, and
 * for the same reason a strong ETag on such a body goes back weak (W/).
 * Matching `mcp-*` by prefix means a protocol header added later needs no
 * change here. Of the `x-dfo-*` names only x-dfo-client goes upstream from the
 * client by default; authorization, x-dfo-caller, x-dfo-caller-principal,
 * x-dfo-surface and x-dfo-account are set by forward.ts. A route can carry
 * more in both directions with a HeaderPass. The Graph API's routes pass
 * CONDITIONAL_CORS_HEADERS (If-None-Match, Origin and the preflight's
 * Access-Control-Request-* up; ETag, Vary and dfo-apis's Access-Control-*
 * back), and the Presentation API's routes pass PRESENTATION_HEADERS, which
 * adds the write token and the slot data's freshness headers to that set.
 */
const REQUEST_PREFIXES = ['mcp-'];
const RESPONSE_PREFIXES = ['mcp-'];

// Request headers worth carrying upstream; everything else (cookies, the
// site's Basic auth, hop-by-hop) stays here.
const REQUEST_HEADERS = ['content-type', 'accept', 'user-agent'];
const CLIENT_HEADER = 'x-dfo-client';
// The APIs' cap on a logged caller-supplied string (dfo_platform/caller.py).
const MAX_CLIENT_LABEL_LENGTH = 256;
// What Python's str.isprintable() rejects, bar the plain space: control, format
// (soft hyphen), surrogate, private-use and unassigned characters, line and
// paragraph separators, and every space separator other than U+0020.
export const NON_PRINTABLE = /[\p{C}\p{Zl}\p{Zp}]|(?! )\p{Zs}/gu;

// Response headers worth carrying back; the rest is the upstream's own
// business (server, date, transfer-encoding…).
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

/** Headers a route carries beyond the defaults, each way. */
export type HeaderPass = { request: readonly string[]; response: readonly string[] };

/**
 * What a conditional, cross-origin read needs beyond the defaults, each way:
 * If-None-Match up and ETag back, so a client revalidates and gets a 304, and
 * CORS, so a page on another origin can read the answer. dfo-apis answers
 * CORS itself, its preflight included, so the proxy forwards the caller's
 * Origin and Access-Control-Request-* headers and passes back the
 * Access-Control-* headers and the Vary dfo-apis answers.
 * The Graph API's routes pass exactly this; PRESENTATION_HEADERS adds to it.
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

/**
 * The Graph API paths below /api/graph that any origin may read. The list
 * mirrors the `public_paths` dfo-apis declares for its variables door
 * (src/graph_api/doors/variables.py in dfo-apis). dfo-apis answers CORS on
 * these paths itself; the Graph route marks a GET or HEAD of one as a public
 * read (ForwardOptions.publicRead in ./forward), so the proxy's own 429 and
 * 502 answers carry PUBLIC_READ_CORS.
 */
export const PUBLIC_GRAPH_PATHS: ReadonlySet<string> = new Set(['/variables', '/variables/table']);

/**
 * The CORS headers on the proxy's own answer to a public read, so a page on
 * another origin reads its status, its problem document, the Retry-After of
 * a 429 and the trace id.
 */
export const PUBLIC_READ_CORS: Readonly<Record<string, string>> = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Expose-Headers': 'Retry-After, X-DFO-Trace-Id',
};

/**
 * What the Presentation API's card and share routes need beyond the defaults:
 * CONDITIONAL_CORS_HEADERS, for the conditional, cross-origin read of a
 * share's slot data, plus the write token that lets a client revise or delete
 * what it made and the slot data's x-dfo-freshness and x-dfo-checked-at (how
 * current the data is and when dfo-apis last checked it).
 */
export const PRESENTATION_HEADERS: HeaderPass = {
    request: ['x-dfo-write-token', ...CONDITIONAL_CORS_HEADERS.request],
    response: [...CONDITIONAL_CORS_HEADERS.response, 'x-dfo-freshness', 'x-dfo-checked-at'],
};

/**
 * The Studio harness's routes pass one response header beyond the defaults,
 * x-dfo-turn-index, the index of the turn each stream carries, which the page
 * keys its transcript on.
 */
export const STUDIO_HEADERS: HeaderPass = {
    request: [],
    response: ['x-dfo-turn-index'],
};

/** The CORS headers of an answer the `/v2` gateway makes itself to a read, which any origin may read. */
export const V2_READ_CORS: Readonly<Record<string, string>> = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Expose-Headers': 'Retry-After, X-DFO-Trace-Id',
};

// Copy the named headers present on `source` onto `into`.
export const pick = (source: Headers, names: readonly string[], into: Headers): void => {
    for (const name of names) {
        const value = source.get(name);

        if (value) {
            into.set(name, value);
        }
    }
};

// Copy the named headers and every header of `source` whose name starts with
// one of `prefixes` onto `into`.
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

/**
 * The x-dfo-client label as the APIs clean it: non-printable characters and
 * surrounding space dropped, then cut to 256 characters. Empty when the
 * header is absent or blank after cleaning.
 */
export const clientLabel = (source: Headers): string => {
    const printable = (source.get(CLIENT_HEADER) ?? '').replace(NON_PRINTABLE, '').trim();

    return [...printable].slice(0, MAX_CLIENT_LABEL_LENGTH).join('');
};

// dfo-apis's _CLIENT_FORMAT: `<name>/<version>`, with an optional `(runtime)`.
const CLIENT_FORMAT = /^([^/\s()]+\/[^\s()]+)(?: \([^()]+\))?$/u;

/**
 * X-DFO-Client's `<name>/<version>` product token, as dfo-apis reads it, or
 * null when the header is absent or has another shape. The request log
 * (requestAgent in src/lib/bot.ts) and the gateway's delivery log read the
 * client through this one parser.
 */
export const clientToken = (headers: Headers): string | null =>
    CLIENT_FORMAT.exec(clientLabel(headers))?.[1] ?? null;

/** The client's request headers that go upstream, plus the `extra` names. */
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

// Node's fetch decodes an encoded body and keeps the upstream's headers, so a
// content-length beside a content-encoding counts bytes the client never gets.
export const dropEncodedLength = (source: Headers, into: Headers): void => {
    if (source.has('content-encoding')) {
        into.delete('content-length');
    }
};

// A strong ETag names exact bytes, and the body of an encoded answer reaches
// the client decoded, so the tag goes back weak (W/), as dfo-apis already
// sends it on a gzip body. A weak tag stays as it is.
const weakenEncodedEtag = (source: Headers, into: Headers): void => {
    const etag = into.get('etag');

    if (source.has('content-encoding') && etag && !etag.startsWith('W/')) {
        into.set('etag', `W/${etag}`);
    }
};

/** The upstream's response headers that go back to the client, plus the `extra` names. */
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
