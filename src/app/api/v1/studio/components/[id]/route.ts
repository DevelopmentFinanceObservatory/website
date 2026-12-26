import type { NextRequest } from 'next/server';

import { getUser } from '@/lib/auth/session';
import { legacyDrawingOf } from '@/lib/components/legacyDrawing';
import {
    COMPONENT_ID,
    LEGACY_CARD_ID,
    componentDrawingPath,
    componentPagesEnabled,
    legacyDrawingPath,
    savedRevision,
} from '@/lib/components/paths';
import { forward } from '@/lib/proxy/forward';
import { dotSegmentProblem, notFoundProblem, requestInvalidProblem } from '@/lib/proxy/problem';
import { forwardablePath } from '@/lib/proxy/surfaces';
import { searchApiBase } from '@/lib/searchApi';
import { forwardSavedCard } from '@/lib/studio/savedCardProxy';
import { visitorToken } from '@/lib/tokens/visitor';

// A revision notification can omit the drawing. Studio reads the exact saved revision here.
export const GET = async (req: NextRequest, { params }: { params: Promise<{ id: string }> }) => {
    const { id } = await params;
    const rest = forwardablePath([id]);

    if (rest === undefined) return dotSegmentProblem();

    const base = searchApiBase();
    const canonical = COMPONENT_ID.test(id);

    if (!componentPagesEnabled()) {
        if (canonical) return notFoundProblem(req.nextUrl.pathname);

        return forward(req, {
            surface: 'api',
            target: `${base}/api/presentation/components${rest}${req.nextUrl.search}`,
            unreachable: 'The Presentation API is unreachable.',
        });
    }

    if (!canonical && !LEGACY_CARD_ID.test(id)) return notFoundProblem(req.nextUrl.pathname);

    const query = req.nextUrl.searchParams;
    const revision = savedRevision(query.get('revision'));

    if (query.size !== 1 || revision === undefined) {
        return requestInvalidProblem('A saved drawing needs one revision.');
    }

    const path = canonical ? componentDrawingPath(id) : legacyDrawingPath(id);

    return forwardSavedCard(req, {
        target: new URL(`${path}?revision=${revision}`, base).href,
        unreachable: 'The component drawing is unreachable.',
        ...(canonical && { sessionUser: async () => (await getUser())?.id ?? null, visitorToken }),
        rewrite: async (upstream) => {
            if (!canonical && upstream.ok) {
                const body = await upstream
                    .clone()
                    .json()
                    .catch(() => null);

                if (!legacyDrawingOf(body, id, revision)) {
                    await upstream.body?.cancel();
                    throw new Error('The saved drawing does not match the card revision.');
                }
            }

            return upstream;
        },
    });
};
