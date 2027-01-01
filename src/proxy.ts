import { NextResponse, type NextRequest } from 'next/server';

import { apisFetch, apisFirstPartyFetch } from '@/lib/apisAuth';
import type { SharesBackend } from '@/lib/chat/apisShares';
import { legacyShareReadPolicy, withdrawnComponentPage } from '@/lib/components/shareReadPolicy';
import { countedBucket, setApisCaller } from '@/lib/proxy/caller';
import { searchApiBase } from '@/lib/searchApi';
import { dataPageNoindex, NOINDEX_HEADER } from '@/lib/crawl';
import { docsCorpusSetting, docsUnconfiguredResponse } from '@/lib/docs/source/setting';
import { isGraphExplorerPath, withRequestPath } from '@/lib/graphExplorer/signIn';
import { isDocsPath, markdownTwinPath, prefersMarkdown } from '@/lib/proxy/markdownAccept';
import { issueVisitorCookie, secureCookieFor } from '@/lib/proxy/visitor';
import { variantRedirect } from '@/lib/studio/variant';

const graphExplorer = (request: NextRequest) =>
    NextResponse.next({ request: { headers: withRequestPath(request.headers, request.nextUrl) } });

/** Set whatever the render does, redirects and errors included. */
const dataPage = (request: NextRequest) => {
    const response = NextResponse.next();

    if (dataPageNoindex(request.nextUrl.searchParams)) {
        response.headers.set(NOINDEX_HEADER.key, NOINDEX_HEADER.value);
    }

    return response;
};

/**
 * A docs page answers HTML or its Markdown twin by `Accept`. The Markdown answer keeps the `Vary:
 * Accept` set here and is `private, no-store`, so no cache serves it for the page. The HTML answer
 * has Next's `Vary` list, which replaces this one, and Next's `no-store`.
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

const layoutVariant = (request: NextRequest) => {
    const { pathname, search } = request.nextUrl;
    const redirect = variantRedirect(pathname, search, {
        secure: secureCookieFor(request.nextUrl),
    });

    if (!redirect) {
        return null;
    }

    const response = NextResponse.redirect(new URL(redirect.location, request.nextUrl), 307);

    // The answer has one visitor's cookie choice, so no shared cache may keep it.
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

/** Files and frames that a shared cache may keep, so they get no visitor cookie. */
const SHARE_READ = /^\/(?:embed\/|api\/|s\/[^/]+\/data\.csv$)/;

/** A component page named by its code is served by the page's id, at the address asked for. */
export const proxy = async (request: NextRequest) => {
    const backend: SharesBackend = {
        // Read by a share's path alone, so every other page is served by a local server without
        // SEARCH_API_BASE, which this throws on.
        get base() {
            return searchApiBase();
        },
        fetch: apisFetch,
        nameCaller: (headers) =>
            setApisCaller(headers, request.headers, 'website', undefined, countedBucket),
        signal: request.signal,
    };
    const legacy = await legacyShareReadPolicy(
        backend,
        request,
        request.nextUrl,
        apisFirstPartyFetch,
    );

    if (legacy instanceof Response) return legacy;

    let served: URL | null = null;

    if (legacy) {
        served = request.nextUrl.clone();
        served.pathname = legacy.serve;
    }

    const gone = await withdrawnComponentPage(backend, request, served ?? request.nextUrl);

    if (gone) return gone;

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
 * Pages only: the first entry skips each name as a whole path segment, so /apiary or
 * /codes-of-conduct would still match, and any path ending in a file extension of either case. The
 * prototypes Worker serves /prototypes. /data and /graph-explorer are listed as well, so their
 * handling never rests on the first entry. The share entries include legacy embeds, downloads and
 * slot reads the first entry skips.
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
