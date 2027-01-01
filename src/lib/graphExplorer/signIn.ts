/** Import only nextPath.ts here, so `node --test` and the proxy can load it. */

import { resolveOnSite } from '../auth/nextPath.ts';

export const GRAPH_EXPLORER_PATH = '/graph-explorer';

/** Set by src/proxy.ts, since a layout has no other way to read the requested path and query. */
export const REQUEST_PATH_HEADER = 'x-dfo-request-path';

/** Overwrites any REQUEST_PATH_HEADER the client sent. */
export const withRequestPath = (
    headers: Headers,
    { pathname, search }: { pathname: string; search: string },
): Headers => {
    const next = new Headers(headers);
    next.set(REQUEST_PATH_HEADER, pathname + search);
    return next;
};

export const isGraphExplorerPath = (pathname: string): boolean =>
    pathname === GRAPH_EXPLORER_PATH || pathname.startsWith(`${GRAPH_EXPLORER_PATH}/`);

/** The path is judged after URL resolution, so dot segments cannot leave the section. */
export const graphExplorerSignIn = (requested: string | null | undefined): string => {
    const url = resolveOnSite(requested);
    const next =
        url !== null && isGraphExplorerPath(url.pathname)
            ? url.pathname + url.search
            : GRAPH_EXPLORER_PATH;

    return `/login?next=${encodeURIComponent(next)}`;
};
