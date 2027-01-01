import {
    protectedShareReadsEnabled,
    readShare,
    type ShareRecord,
    SharesError,
    type SharesBackend,
} from '../chat/apisShares.ts';
import { failedOperation } from '../proxy/failedOperation.ts';
import { problem } from '../proxy/problem.ts';
import { isBrowserPrefetch } from '../proxy/requestLog.ts';
import { publicCsv, SHARE_CSV_PATH } from '../share/publicCsv.ts';

import { boundedCache } from '../boundedCache.ts';
import { EMBED_FOOT_PARAM, EMBED_PIN_PARAM } from '../studio/embedHost.ts';
import { ComponentError, isWithdrawal, readComponent, resolveComponentAlias } from './client.ts';
import { COMPONENT_ID, shareUnder } from './paths.ts';
import { editedSince, legacyShareRedirect } from './shareRedirect.ts';
import { withdrawnPage } from './withdrawnPage.ts';

const LEGACY_SHARE = /^[A-Za-z0-9]{8}$/;
const PAGE_PATH = /^\/(?:s|embed)\/([^/]+)$/;
const DOWNLOAD_PATH = /^\/s\/([^/]+)\/(?:data\.csv|download(?:\/preparing)?)$/;
const PUBLIC_API_PATH =
    /^\/api\/share\/([^/]+)\/(?:embed-fallback|cards\/[^/]+\/(?:data|refresh))$/;
const SLOT_REFRESH_PATH = /^\/api\/share\/([^/]+)\/cards\/[^/]+\/refresh$/;
const COMPONENT_PAGE_PATH = /^\/s\/([^/]+)$/;
const WITHDRAWN_TITLE = 'This share is no longer available.';
// The words the embed shows for the same component (src/app/embed/not-found.tsx).
const WITHDRAWN_COMPONENT_TITLE = 'This chart is no longer available.';
// The longest the proxy holds a page for a withdrawal check.
const CHECK_TIMEOUT_MS = 3_000;

const REMEMBERED_MS = 60_000;
/** Whose an 8-character id that leads to a page is. A page made from a v1 share has the share's id as
 *  its code, and until the owner edits the page that id's own files are the share's. The API states
 *  no code for a page that lacks notes, text cards or a theme of the share, whose id stays the share's. */
type CodeOwner = 'page' | 'edited page' | 'share';

// Whose each id is, by the id and the page it leads to. Every card of a page asks.
const owners = boundedCache<CodeOwner>(500, () => Date.now());

const ownerKey = (id: string, page: string): string => `${id} ${page}`;

// `found` is the share the caller read under `id`, null when there is none.
const ownerOf = async (
    backend: SharesBackend,
    id: string,
    page: string,
    found?: ShareRecord | null,
): Promise<CodeOwner> => {
    const key = ownerKey(id, page);
    const known = owners.get(key);

    if (known !== undefined) return known;

    const decide = async (): Promise<CodeOwner> => {
        const read = await readComponent(backend, page, { throwWithdrawn: true });

        if (read?.component.shareCode !== id) return 'share';

        const share = found === undefined ? await readShare(backend, id) : found;

        if (!share) return 'page';

        return editedSince(share, read.component) ? 'edited page' : 'share';
    };
    const owner = await decide();

    owners.set(key, owner, Date.now() + REMEMBERED_MS);

    return owner;
};

// Whether a file request names a card of the v1 share, which the page's own files cannot answer.
const namesShareCard = (pathname: string, query: URLSearchParams): boolean =>
    pathname.includes('/cards/') || query.has('component_id');

function legacyRead(request: Request, pathname: string): { id: string; page: boolean } | null {
    const page = PAGE_PATH.exec(pathname);
    const matched =
        request.method === 'GET' || request.method === 'HEAD'
            ? (page ?? DOWNLOAD_PATH.exec(pathname) ?? PUBLIC_API_PATH.exec(pathname))
            : request.method === 'POST'
              ? SLOT_REFRESH_PATH.exec(pathname)
              : null;

    if (!matched?.[1]) return null;

    try {
        const id = decodeURIComponent(matched[1]);

        return LEGACY_SHARE.test(id) ? { id, page: page !== null } : null;
    } catch {
        return null;
    }
}

function withdrawn(request: Request, page: boolean, title = WITHDRAWN_TITLE): Response {
    const headers = { 'Cache-Control': 'private, no-store', 'X-Robots-Tag': 'noindex' };
    const { pathname } = new URL(request.url);
    const answer = page
        ? new Response(withdrawnPage(title, pathname.startsWith('/embed/')), {
              status: 410,
              headers: { ...headers, 'Content-Type': 'text/html; charset=utf-8' },
          })
        : problem({
              status: 410,
              code: 'component_withdrawn',
              detail: title,
              retryable: false,
              headers,
          });

    const response = SHARE_CSV_PATH.test(pathname) ? publicCsv(answer) : answer;

    if (request.method !== 'HEAD') return response;

    void response.body?.cancel();

    return new Response(null, { status: response.status, headers: response.headers });
}

const checkSignal = (request: Request): AbortSignal =>
    AbortSignal.any([AbortSignal.timeout(CHECK_TIMEOUT_MS), request.signal]);

/** The 410 page of a withdrawn component's `/s/<id>`, or null for any other request. A Next page can
 *  answer 404 and no 410, so the proxy answers in its place. A check that fails leaves the request to
 *  the page, and so does a browser's prefetch, which reads nothing. */
export async function withdrawnComponentPage(
    backend: SharesBackend,
    request: Request,
    url: Pick<URL, 'pathname'>,
): Promise<Response | null> {
    const id = COMPONENT_PAGE_PATH.exec(url.pathname.replace(/\/$/, ''))?.[1];

    if (!id || !COMPONENT_ID.test(id) || !['GET', 'HEAD'].includes(request.method)) return null;
    if (isBrowserPrefetch(request.headers)) return null;

    try {
        await readComponent({ ...backend, signal: checkSignal(request) }, id, {
            throwWithdrawn: true,
        });
    } catch (error) {
        if (isWithdrawal(error)) return withdrawn(request, true, WITHDRAWN_COMPONENT_TITLE);

        // A reader who left cancels the read, and data past its keeping is the page's to say.
        if (!request.signal.aborted && !(error instanceof ComponentError && error.status === 410)) {
            failedOperation('share_component_read', error);
        }
    }

    return null;
}

// The page `id` leads to. A refusal that may pass is logged and reads as none, so the share is still
// checked.
const aliasOf = (backend: SharesBackend, id: string): Promise<{ id: string } | null> =>
    resolveComponentAlias(backend, id, { throwWithdrawn: true, throwFailed: true }).catch(
        (error: unknown) => {
            const status = error instanceof ComponentError ? error.status : undefined;

            if (status === undefined || status === 410) throw error;

            failedOperation('share_alias_read', error);

            return null;
        },
    );

/** What the proxy does with a request for an 8-character id: a `Response` to answer in its place, or
 *  the path of the component page that has the id as its code, to serve under the address asked for.
 *  An id that is a v1 share's too serves the page once the page replaces the share, the files that the
 *  page's own links name (`page_revision`), and the other files once a page that states the code is edited.
 *  Null leaves the request as it is. A fresh alias response can suppress a legacy drawing that the
 *  site still has cached. `redirects` moves a page that its component page replaces, whose drawings
 *  `drawingFetch` reads (`legacyShareRedirect`). */
export async function legacyShareReadPolicy(
    backend: SharesBackend,
    request: Request,
    url: Pick<URL, 'href' | 'pathname' | 'search'>,
    checkAlias: boolean,
    redirects: boolean,
    drawingFetch: SharesBackend['fetch'],
): Promise<Response | { serve: string } | null> {
    const pathname = url.pathname.replace(/\/$/, '');
    const legacy = legacyRead(request, pathname);

    if (!legacy) return null;

    const query = new URLSearchParams(url.search);
    const deadline = AbortSignal.timeout(CHECK_TIMEOUT_MS);
    const probe = { ...backend, signal: AbortSignal.any([deadline, request.signal]) };

    try {
        const alias = checkAlias ? await aliasOf(probe, legacy.id) : null;

        if (alias && !legacy.page && query.has('page_revision')) {
            return { serve: shareUnder(pathname, alias.id) };
        }

        const share =
            legacy.page &&
            protectedShareReadsEnabled() &&
            !(alias && owners.get(ownerKey(legacy.id, alias.id)) === 'page')
                ? await readShare(probe, legacy.id)
                : null;

        if (alias) {
            const owner = await ownerOf(
                probe,
                legacy.id,
                alias.id,
                legacy.page ? share : undefined,
            );
            // A site page that frames the share beside its data asks for the share itself.
            const framed = query.has(EMBED_PIN_PARAM) || query.has(EMBED_FOOT_PARAM);
            const edited =
                owner === 'edited page' &&
                !(legacy.page ? framed : namesShareCard(pathname, query));

            if (owner === 'page' || edited) return { serve: shareUnder(pathname, alias.id) };
        }

        if (
            alias &&
            share &&
            redirects &&
            url.search === '' &&
            pathname.endsWith(`/${legacy.id}`)
        ) {
            const location = await legacyShareRedirect(
                backend,
                drawingFetch,
                pathname,
                share,
                alias.id,
                deadline,
            );

            // The page has this id as its code, so it is shown where the share was.
            if (location === pathname) return { serve: shareUnder(pathname, alias.id) };

            // Next parses a proxy's Location without a base, then sends it as a
            // path when its host is the request URL's own. The browser keeps
            // the host it asked, and no request header can name another.
            return location
                ? new Response(null, {
                      status: 308,
                      headers: {
                          Location: new URL(location, url.href).href,
                          'Cache-Control': 'private, no-store',
                      },
                  })
                : null;
        }
    } catch (error) {
        if (
            error instanceof SharesError &&
            error.status === 410 &&
            error.code === 'version_withdrawn'
        ) {
            return withdrawn(request, legacy.page);
        }
        if (
            error instanceof ComponentError &&
            error.status === 410 &&
            error.code === 'component_withdrawn'
        ) {
            return withdrawn(request, legacy.page);
        }

        // A reader who left cancels the read.
        if (!request.signal.aborted) failedOperation('share_alias_read', error);
    }

    return null;
}
