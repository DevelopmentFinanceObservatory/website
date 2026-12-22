import type { NextRequest } from 'next/server';

import { notFoundProblem, requestInvalidProblem } from './problem.ts';

/**
 * The docs API reference's playground route (src/app/api/docs/playground).
 * Fumadocs OpenAPI's playground sends every request to its `proxyUrl` as a
 * POST, with the call's absolute URL in `url` and its method in `method`
 * (fumadocs-openapi's playground/fetcher). This route answers only a call to
 * one of this site's own /api/v1 routes, or to /codes/{code}, on the host
 * that served the page: it
 * builds the call as a request to that route, with the caller's headers and
 * body, and hands it to the route's own handler, so the call is counted,
 * keyed and forwarded exactly as a direct call to the route would be. Any
 * other target or method is refused with a `request_invalid` problem
 * document, and no request leaves the site for it. The route refuses a POST
 * from another origin before it calls playgroundCall.
 *
 * The request built here is marked (isDocsPlaygroundCall), so forward()
 * sends dfo-apis `X-DFO-Source: docs-playground`. A client's own
 * X-DFO-Source never crosses the proxy (src/lib/proxy/headers), so only this
 * route can set it. The request log (src/lib/proxy/requestLog) records the
 * route's lines with `source: "docs_playground"`.
 *
 * No Next.js runtime imports, so `node --test` loads it.
 */

/** The route's path, which the reference pages name as the playground's `proxyUrl`. */
export const DOCS_PLAYGROUND_PATH = '/api/docs/playground';

/** The header forward() sends dfo-apis on a playground call, and its value. */
export const SOURCE_HEADER = 'x-dfo-source';
export const DOCS_PLAYGROUND_SOURCE = 'docs-playground';

/** The `source` a request log line records for a call to the playground route. */
export const DOCS_PLAYGROUND_LOG_SOURCE = 'docs_playground';

// The site's public API and its refusal-code registry, the paths the
// playground may call.
const TARGET_PREFIXES = ['/api/v1/', '/codes/'];

// The methods an operation in the published document uses.
const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const;

export type PlaygroundMethod = (typeof METHODS)[number];

/** The request a playground call is built from. */
export type PlaygroundCallInit = {
    method: PlaygroundMethod;
    headers: Headers;
    body?: ReadableStream<Uint8Array>;
    signal: AbortSignal;
    duplex?: 'half';
};

/** A route's handler for one method, given its decoded path segments below `prefix`. */
export type PlaygroundHandler = (req: NextRequest, segments: string[]) => Promise<Response>;

/**
 * One route the playground may call, as the playground reaches it: the path it serves, and
 * whether it takes no segments below that path (`exact`), at least one
 * (`some`, a `[...path]` route) or any number (`any`, `[[...path]]`).
 */
export type PlaygroundRoute = {
    prefix: string;
    segments: 'exact' | 'some' | 'any';
    handlers: Partial<Record<PlaygroundMethod, PlaygroundHandler>>;
};

// Shared across Next's per-route bundles, like the served docs corpus.
const MARKED = Symbol.for('dfo.proxy.docsPlayground');
const marked = ((globalThis as { [MARKED]?: WeakSet<Request> })[MARKED] ??= new WeakSet());

/** Whether `req` is a call the playground route built. */
export const isDocsPlaygroundCall = (req: Request): boolean => marked.has(req);

const isMethod = (value: string): value is PlaygroundMethod =>
    (METHODS as readonly string[]).includes(value);

// The hosts the request names itself by: its Host, and the X-Forwarded-Host
// a front proxy sets. A caller controls both headers, so matching them only
// gives a reader who pastes another server's URL a clear refusal; the
// handler a call reaches depends on its path alone. It is not a security
// control.
const ownHosts = (req: Request): Set<string> =>
    new Set(
        [req.headers.get('host'), req.headers.get('x-forwarded-host'), new URL(req.url).host]
            .flatMap((value) => value?.split(',') ?? [])
            .map((value) => value.trim().toLowerCase())
            .filter(Boolean),
    );

/**
 * The URL the playground asked for, when it is one of this site's /api/v1 or
 * /codes paths over http or https on a host the request names, with no userinfo or
 * fragment; otherwise the reason it is refused.
 */
export const playgroundTarget = (
    req: Request,
    raw: string | null,
): { url: URL } | { refused: string } => {
    const url = raw === null ? null : URL.parse(raw);

    if (!url) {
        return { refused: 'The playground needs the absolute URL of the call in `url`.' };
    }

    if (
        (url.protocol !== 'http:' && url.protocol !== 'https:') ||
        url.username ||
        url.password ||
        !ownHosts(req).has(url.host.toLowerCase()) ||
        !TARGET_PREFIXES.some((prefix) => url.pathname.startsWith(prefix))
    ) {
        return { refused: 'The playground calls only this site’s own /api/v1 and /codes routes.' };
    }

    return { url };
};

const decodeSegment = (segment: string): string | undefined => {
    try {
        return decodeURIComponent(segment);
    } catch {
        return undefined;
    }
};

// The route serving `pathname`, the longest prefix first, and the decoded
// segments below its prefix.
const routeFor = (
    pathname: string,
    routes: readonly PlaygroundRoute[],
): { route: PlaygroundRoute; segments: string[] } | undefined => {
    for (const route of routes.toSorted((a, b) => b.prefix.length - a.prefix.length)) {
        if (pathname !== route.prefix && !pathname.startsWith(`${route.prefix}/`)) {
            continue;
        }

        const rest = pathname.slice(route.prefix.length + 1);
        // Next hands a route its segments decoded once, so this does the same.
        const segments = rest === '' ? [] : rest.split('/').map(decodeSegment);

        if (segments.some((segment) => segment === undefined)) {
            return undefined;
        }

        const decoded = segments as string[];
        const fits =
            route.segments === 'any' ||
            (route.segments === 'exact' ? decoded.length === 0 : decoded.length > 0);

        if (fits) {
            return { route, segments: decoded };
        }
    }

    return undefined;
};

// The caller's headers, less those that describe the POST to this route's
// body rather than the call's.
const callHeaders = (req: Request, method: PlaygroundMethod): Headers => {
    const headers = new Headers(req.headers);

    headers.delete('content-length');

    if (method === 'GET') {
        headers.delete('content-type');
    }

    return headers;
};

/**
 * Answer one playground POST: refuse it, or build the call it names and hand
 * it to the matching route in `routes`. `create` builds the call's request
 * (Next's NextRequest in the route).
 */
export const playgroundCall = async (
    req: Request,
    routes: readonly PlaygroundRoute[],
    create: (url: URL, init: PlaygroundCallInit) => NextRequest,
): Promise<Response> => {
    const params = new URL(req.url).searchParams;
    const target = playgroundTarget(req, params.get('url'));

    if ('refused' in target) {
        return requestInvalidProblem(target.refused);
    }

    const method = (params.get('method') ?? 'GET').toUpperCase();

    if (!isMethod(method)) {
        return requestInvalidProblem(`The playground does not send ${method} requests.`);
    }

    const { url } = target;
    const match = routeFor(url.pathname, routes);
    const handler = match?.route.handlers[method];

    if (!match || !handler) {
        return notFoundProblem(url.pathname);
    }

    const body = method === 'GET' ? null : req.body;
    const call = create(url, {
        method,
        headers: callHeaders(req, method),
        signal: req.signal,
        // A streamed request body needs `duplex` in Node's fetch.
        ...(body && { body, duplex: 'half' }),
    });

    marked.add(call);

    return handler(call, match.segments);
};
