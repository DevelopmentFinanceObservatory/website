import { NextResponse, type NextRequest } from 'next/server';

import { apisFetch, apisFirstPartyFetch } from '@/lib/apisAuth';
import { protectedShareReadsEnabled, type SharesBackend } from '@/lib/chat/apisShares';
import { componentPagesEnabled } from '@/lib/components/paths';
import { legacyShareReadPolicy, withdrawnComponentPage } from '@/lib/components/shareReadPolicy';
import { countedBucket, setApisCaller } from '@/lib/proxy/caller';
import { searchApiBase } from '@/lib/searchApi';
import { dataPageNoindex, NOINDEX_HEADER } from '@/lib/crawl';
import { docsCorpusSetting, docsUnconfiguredResponse } from '@/lib/docs/source/setting';
import { isGraphExplorerPath, withRequestPath } from '@/lib/graphExplorer/signIn';
import { isDocsPath, markdownTwinPath, prefersMarkdown } from '@/lib/proxy/markdownAccept';
import { issueVisitorCookie, secureCookieFor } from '@/lib/proxy/visitor';
import { variantRedirect } from '@/lib/studio/variant';

/** A Graph Explorer request carries its path and query (withRequestPath). */
const graphExplorer = (request: NextRequest) =>
    NextResponse.next({ request: { headers: withRequestPath(request.headers, request.nextUrl) } });

/**
 * `X-Robots-Tag` on a /data response the page's metadata keeps out of
 * search (dataPageRobots): a version link or a search share. The header
 * holds whatever the render does, redirects and errors included.
 */
const dataPage = (request: NextRequest) => {
    const response = NextResponse.next();

    if (dataPageNoindex(request.nextUrl.searchParams)) {
        response.headers.set(NOINDEX_HEADER.key, NOINDEX_HEADER.value);
    }

    return response;
};

/**
 * A docs page answers HTML or its Markdown twin by `Accept`, and the proxy
 * adds `Vary: Accept`. A GET or HEAD that prefers `text/markdown` is
 * rewritten to the twin's URL (markdownTwinPath); that answer keeps the
 * `Vary` and is `private, no-store`, so no cache serves it for the page.
 * The HTML answer carries Next's own `Vary` list, which replaces the proxy's,
 * and Next's `no-store`, so no shared cache keeps it either. With no docs
 * corpus set, a corpus page answers 503 (docsUnconfiguredResponse).
 */
const docsPage = (request: NextRequest) => {
    const twin = markdownTwinPath(request.nextUrl.pathname);

    if (twin !== null && !docsCorpusSetting()) {
        const unavailable = docsUnconfiguredResponse();

        return new NextResponse(unavailable.body, unavailable);
    }
    const negotiated =
        twin !== null &&
        (request.method === 'GET' || request.method === 'HEAD') &&
        prefersMarkdown(request.headers.get('accept'));
    const response = negotiated
        ? NextResponse.rewrite(new URL(twin, request.nextUrl))
        : NextResponse.next();

    response.headers.append('Vary', 'Accept');

    if (negotiated) {
        response.headers.set('Cache-Control', 'private, no-store');
    }

    return response;
};

const DATA_PATH = '/data';

/**
 * A Studio page carrying `?studio=prompt|classic` answers 307 to itself
 * without the parameter and sets the session cookie the page reads
 * (variantRedirect).
 */
const layoutVariant = (request: NextRequest) => {
    const { pathname, search } = request.nextUrl;
    const redirect = variantRedirect(pathname, search, {
        secure: secureCookieFor(request.nextUrl),
    });

    if (!redirect) {
        return null;
    }

    const response = NextResponse.redirect(new URL(redirect.location, request.nextUrl), 307);

    // The answer carries one visitor's cookie choice, so no shared cache
    // may keep it.
    response.headers.set('Cache-Control', 'private, no-store');

    if (redirect.cookie) {
        response.cookies.set(redirect.cookie);
    }

    return response;
};

/** `served` is the address of the page to answer with, when it is not the one asked for. */
const pageResponse = (request: NextRequest, served: URL | null) => {
    const { pathname } = request.nextUrl;
    const variant = layoutVariant(request);

    if (variant) {
        return variant;
    }

    if (served) {
        return NextResponse.rewrite(served);
    }

    if (isGraphExplorerPath(pathname)) {
        return graphExplorer(request);
    }

    if (isDocsPath(pathname)) {
        return docsPage(request);
    }

    return pathname === DATA_PATH ? dataPage(request) : NextResponse.next();
};

/**
 * The share reads the matcher adds to the pages: embeds, the CSV file and
 * the card routes. They are files and frames that a shared cache may keep,
 * so they get no visitor cookie.
 */
const SHARE_READ = /^\/(?:embed\/|api\/|s\/[^/]+\/data\.csv$)/;

/**
 * Every page request, document load or RSC fetch, gets its Studio layout
 * redirect, Graph Explorer, docs or /data handling, then a `dfo_v`
 * visitor cookie when one is due (issueVisitorCookie). A share read
 * (SHARE_READ) passes through as it came. A request that names a component
 * page by its code is served by the page's id, at the address asked for.
 */
export const proxy = async (request: NextRequest) => {
    const componentPages = componentPagesEnabled();
    let served: URL | null = null;

    if (protectedShareReadsEnabled()) {
        const backend: SharesBackend = {
            base: searchApiBase(),
            fetch: apisFetch,
            nameCaller: (headers) =>
                setApisCaller(headers, request.headers, 'website', undefined, countedBucket),
            signal: request.signal,
        };
        const legacy = await legacyShareReadPolicy(
            backend,
            request,
            request.nextUrl,
            componentPages,
            process.env.V2_COMPONENT_SHARE_REDIRECTS_ENABLED === 'true',
            apisFirstPartyFetch,
        );

        if (legacy instanceof Response) return legacy;

        if (legacy) {
            served = request.nextUrl.clone();
            served.pathname = legacy.serve;
        }

        const gone =
            componentPages &&
            (await withdrawnComponentPage(backend, request, served ?? request.nextUrl));

        if (gone) return gone;
    }

    if (SHARE_READ.test(request.nextUrl.pathname)) {
        return served ? NextResponse.rewrite(served) : NextResponse.next();
    }

    const response = pageResponse(request, served);
    const cookie = issueVisitorCookie(request);

    if (cookie) {
        response.cookies.set(cookie);
    }

    return response;
};

/**
 * Pages only: the first entry skips /api, /v, /v2, /mcp, /openapi.json, /codes,
 * /embed and /prototypes (served by the prototypes Worker), each as a whole
 * path segment, so /apiary or /codes-of-conduct would still match. It also
 * skips Next's own files and any path ending in a file extension of either
 * case. /data and /graph-explorer are listed on their own as well, so their
 * handling never rests on the first entry. The share entries include legacy
 * embeds, downloads and slot reads the first entry skips.
 */
export const config = {
    matcher: [
        '/((?!(?:api|v|v2|mcp|openapi\\.json|codes|embed|prototypes)(?:/|$)|_next/|.*\\.[a-zA-Z0-9]+$).*)',
        '/data',
        '/graph-explorer',
        '/graph-explorer/:path*',
        '/embed/:id((?:[A-Za-z0-9]|%[0-9A-Fa-f]{2}){8})',
        '/s/:id((?:[A-Za-z0-9]|%[0-9A-Fa-f]{2}){8})/data.csv',
        '/api/share/:id((?:[A-Za-z0-9]|%[0-9A-Fa-f]{2}){8})/embed-fallback',
        '/api/share/:id((?:[A-Za-z0-9]|%[0-9A-Fa-f]{2}){8})/cards/:cardId/data',
        '/api/share/:id((?:[A-Za-z0-9]|%[0-9A-Fa-f]{2}){8})/cards/:cardId/refresh',
    ],
};
