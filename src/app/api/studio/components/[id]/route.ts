import { NextRequest } from 'next/server';

import { apisFetch } from '@/lib/apisAuth';
import { readLegacyDrawing } from '@/lib/components/legacyDrawing';
import { componentPagesEnabled } from '@/lib/components/paths';
import { setApisCaller } from '@/lib/proxy/caller';
import { forward } from '@/lib/proxy/forward';
import { dotSegmentProblem } from '@/lib/proxy/problem';
import { forwardablePath } from '@/lib/proxy/surfaces';
import { searchApiBase } from '@/lib/searchApi';

// Studio reads a saved drawing here when its stream carries the revision
// without the payload. Prefer an equivalent v2 read, then the saved v1 card.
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
