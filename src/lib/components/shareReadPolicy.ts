import type { SharesBackend } from '../chat/apisShares.ts';
import { failedOperation } from '../proxy/failedOperation.ts';
import { problem } from '../proxy/problem.ts';

import { ComponentError, resolveComponentAlias } from './client.ts';
import { legacyShareRedirect } from './shareRedirect.ts';

const LEGACY_SHARE = /^[A-Za-z0-9]{8}$/;
const PAGE_PATH = /^\/(?:s|embed)\/([^/]+)$/;
const DOWNLOAD_PATH = /^\/s\/([^/]+)\/(?:data\.csv|download(?:\/preparing)?)$/;
const PUBLIC_API_PATH =
    /^\/api\/share\/([^/]+)\/(?:embed-fallback|cards\/[^/]+\/(?:data|refresh))$/;
const SLOT_REFRESH_PATH = /^\/api\/share\/([^/]+)\/cards\/[^/]+\/refresh$/;
const WITHDRAWN_TITLE = 'This share is no longer available.';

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

function withdrawn(request: Request, page: boolean): Response {
    const headers = { 'Cache-Control': 'private, no-store', 'X-Robots-Tag': 'noindex' };
    const response = page
        ? new Response(
              `<!doctype html><html lang="en"><meta charset="utf-8"><title>${WITHDRAWN_TITLE}</title><main><h1>${WITHDRAWN_TITLE}</h1></main></html>`,
              { status: 410, headers: { ...headers, 'Content-Type': 'text/html; charset=utf-8' } },
          )
        : problem({
              status: 410,
              code: 'component_withdrawn',
              detail: WITHDRAWN_TITLE,
              retryable: false,
              headers,
          });

    if (request.method !== 'HEAD') return response;

    void response.body?.cancel();

    return new Response(null, { status: response.status, headers: response.headers });
}

/** A fresh alias response can suppress a legacy drawing that the site still has cached. `redirects`
 *  moves a page that its component page replaces, whose drawings `drawingFetch` reads
 *  (`legacyShareRedirect`). */
export async function legacyShareReadPolicy(
    backend: SharesBackend,
    request: Request,
    url: Pick<URL, 'href' | 'pathname' | 'search'>,
    redirects: boolean,
    drawingFetch: SharesBackend['fetch'],
): Promise<Response | null> {
    const pathname = url.pathname.replace(/\/$/, '');
    const legacy = legacyRead(request, pathname);

    if (!legacy) return null;

    try {
        if (redirects && legacy.page && url.search === '' && pathname.endsWith(`/${legacy.id}`)) {
            const location = await legacyShareRedirect(
                backend,
                drawingFetch,
                { pathname, search: '' },
                request.method,
            );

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

        await resolveComponentAlias(
            { ...backend, signal: AbortSignal.any([AbortSignal.timeout(3_000), request.signal]) },
            legacy.id,
            { throwWithdrawn: true },
        );
    } catch (error) {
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
