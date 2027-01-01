import type { NextRequest } from 'next/server';

import { notFoundProblem, requestInvalidProblem } from './problem.ts';

/**
 * The docs API reference's playground route. Fumadocs OpenAPI's playground sends every request to
 * its `proxyUrl` as a POST, with the call's URL in `url` and its method in `method`. This route
 * answers only a call to this site's /v2 and /v/{cv} routes, and hands it to the route's handler,
 * so the call is keyed and forwarded as a direct call would be. No request leaves the site for any
 * other target. The route must refuse a POST from another origin before it calls playgroundCall.
 *
 * The request built here is marked, so forward() sends dfo-apis `X-DFO-Source: docs-playground`. A
 * client's X-DFO-Source never crosses the proxy, so only this route can set it.
 *
 * No Next.js runtime imports, so `node --test` loads it.
 */

export const DOCS_PLAYGROUND_PATH = '/api/docs/playground';

export const SOURCE_HEADER = 'x-dfo-source';
export const DOCS_PLAYGROUND_SOURCE = 'docs-playground';

export const DOCS_PLAYGROUND_LOG_SOURCE = 'docs_playground';

const TARGET = /^\/v2?(?:\/|$)/;

const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const;

export type PlaygroundMethod = (typeof METHODS)[number];

export type PlaygroundCallInit = {
    method: PlaygroundMethod;
    headers: Headers;
    body?: ReadableStream<Uint8Array>;
    signal: AbortSignal;
    duplex?: 'half';
};

export type PlaygroundHandler = (req: NextRequest, segments: string[]) => Promise<Response>;

/** `exact` takes no segments below the path, `some` at least one and `any` any number. */
export type PlaygroundRoute = {
    prefix: string;
    segments: 'exact' | 'some' | 'any';
    handlers: Partial<Record<PlaygroundMethod, PlaygroundHandler>>;
};

// Shared across Next's per-route bundles, like the served docs corpus.
const MARKED = Symbol.for('dfo.proxy.docsPlayground');
const marked = ((globalThis as { [MARKED]?: WeakSet<Request> })[MARKED] ??= new WeakSet());

export const isDocsPlaygroundCall = (req: Request): boolean => marked.has(req);

const isMethod = (value: string): value is PlaygroundMethod =>
    (METHODS as readonly string[]).includes(value);

// Not a security control: a caller controls both Host and X-Forwarded-Host. Matching them gives a
// reader who pastes another server's URL a clear refusal, and the handler a call reaches depends on
// its path alone.
const ownHosts = (req: Request): Set<string> =>
    new Set(
        [req.headers.get('host'), req.headers.get('x-forwarded-host'), new URL(req.url).host]
            .flatMap((value) => value?.split(',') ?? [])
            .map((value) => value.trim().toLowerCase())
            .filter(Boolean),
    );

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
        !TARGET.test(url.pathname)
    ) {
        return { refused: 'The playground calls only this site’s own /v2 and /v routes.' };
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

// Without the headers that describe the POST to this route rather than the call.
const callHeaders = (req: Request, method: PlaygroundMethod): Headers => {
    const headers = new Headers(req.headers);

    headers.delete('content-length');

    if (method === 'GET') {
        headers.delete('content-type');
    }

    return headers;
};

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
