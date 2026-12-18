import { NextRequest } from 'next/server';

import { apisFetch } from '@/lib/apisAuth';
import { getUser } from '@/lib/auth/session';
import { readLegacyDrawing } from '@/lib/components/legacyDrawing';
import { COMPONENT_ID, componentPagesEnabled, componentPath } from '@/lib/components/paths';
import { setApisCaller } from '@/lib/proxy/caller';
import { forward } from '@/lib/proxy/forward';
import { dotSegmentProblem, notFoundProblem, requestInvalidProblem } from '@/lib/proxy/problem';
import { forwardablePath } from '@/lib/proxy/surfaces';
import { searchApiBase } from '@/lib/searchApi';
import { visitorToken } from '@/lib/tokens/visitor';

// Studio reads a saved drawing here when its stream carries the revision
// without the payload. Prefer an equivalent v2 read, then the saved v1 card.
export const GET = async (req: NextRequest, { params }: { params: Promise<{ id: string }> }) => {
    const { id } = await params;
    const rest = forwardablePath([id]);

    if (rest === undefined) {
        return dotSegmentProblem();
    }

    const base = searchApiBase();
    const query = req.nextUrl.searchParams;
    const revision = query.get('revision');
    const exactRevision = query.size === 1 && revision && /^[1-9][0-9]{0,9}$/.test(revision);

    if (COMPONENT_ID.test(id)) {
        if (!componentPagesEnabled()) return notFoundProblem(req.nextUrl.pathname);
        if (!exactRevision) return requestInvalidProblem('A saved drawing needs one revision.');

        const view = new URLSearchParams({ view: 'presentation', revision });

        return forward(req, {
            surface: 'api',
            target: new URL(`${componentPath(id)}?${view}`, base).href,
            unreachable: 'The component drawing is unreachable.',
            sessionUser: async () => (await getUser())?.id ?? null,
            visitorToken,
            rewrite: async (upstream) => {
                const headers = new Headers(upstream.headers);
                headers.set('cache-control', 'private, no-store');

                return new Response(upstream.body, { status: upstream.status, headers });
            },
        });
    }

    return forward(req, {
        surface: 'api',
        target: `${base}/api/presentation/components${rest}${req.nextUrl.search}`,
        unreachable: 'The Presentation API is unreachable.',
        admit:
            componentPagesEnabled() && exactRevision
                ? async () => {
                      const exact = await readLegacyDrawing(
                          {
                              base,
                              fetch: apisFetch,
                              nameCaller: (headers) =>
                                  setApisCaller(headers, req.headers, 'website'),
                              signal: req.signal,
                          },
                          id,
                          Number(revision),
                      );

                      return exact
                          ? Response.json(exact, {
                                headers: { 'cache-control': 'private, no-store' },
                            })
                          : null;
                  }
                : undefined,
    });
};
