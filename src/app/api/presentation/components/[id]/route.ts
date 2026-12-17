import { NextRequest } from 'next/server';

import { apisFetch } from '@/lib/apisAuth';
import { readLegacyDrawing } from '@/lib/components/legacyDrawing';
import { componentPagesEnabled } from '@/lib/components/paths';
import { setApisCaller } from '@/lib/proxy/caller';
import { forward } from '@/lib/proxy/forward';
import { dotSegmentProblem } from '@/lib/proxy/problem';
import { forwardablePath } from '@/lib/proxy/surfaces';
import { searchApiBase } from '@/lib/searchApi';

// The Presentation API's component read (GET /api/presentation/components/
// {id}?revision=N: one revision's stored intent, fact summary and resolved
// payload), mirrored under the site's domain — see src/lib/proxy/forward.
// Studio reads a revision here when its `component.revised` frame carries
// no payload. This route only reads: cards are created and revised through
// /api/v1/presentation/components, and dfo-apis bounds them per caller.
export const GET = async (req: NextRequest, { params }: { params: Promise<{ id: string }> }) => {
    const { id } = await params;
    const rest = forwardablePath([id]);

    if (rest === undefined) {
        return dotSegmentProblem();
    }

    const base = searchApiBase();
    const [key, value] = Array.from(req.nextUrl.searchParams.entries())[0] ?? [];

    return forward(req, {
        surface: 'api',
        target: `${base}/api/presentation/components${rest}${req.nextUrl.search}`,
        unreachable: 'The Presentation API is unreachable.',
        admit:
            componentPagesEnabled() &&
            req.nextUrl.searchParams.size === 1 &&
            key === 'revision' &&
            value &&
            /^[1-9][0-9]{0,9}$/.test(value)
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
                          Number(value),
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
