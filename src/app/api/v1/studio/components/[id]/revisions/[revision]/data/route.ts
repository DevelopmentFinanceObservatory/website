import type { NextRequest } from 'next/server';

import { getUser } from '@/lib/auth/session';
import {
    COMPONENT_ID,
    LEGACY_CARD_ID,
    componentBundleHref,
    componentCsvHref,
    componentPagesEnabled,
    legacyDrawingDataPath,
    savedRevision,
} from '@/lib/components/paths';
import { forward } from '@/lib/proxy/forward';
import { dotSegmentProblem, notFoundProblem, requestInvalidProblem } from '@/lib/proxy/problem';
import { isForwardablePath } from '@/lib/proxy/surfaces';
import { searchApiBase } from '@/lib/searchApi';
import { componentDataTarget } from '@/lib/studio/cardDownload';
import { forwardSavedCard } from '@/lib/studio/savedCardProxy';
import { visitorToken } from '@/lib/tokens/visitor';

// Legacy exports come from the original card revision. A native card has its CSV
// selection and the bundle stored with the version it was drawn on.
export const GET = async (
    req: NextRequest,
    { params }: { params: Promise<{ id: string; revision: string }> },
) => {
    const { id, revision } = await params;

    // encodeURIComponent leaves `.` and `..` as they are, so a bare dot id
    // would climb out of the components path once fetch resolves the URL.
    if (!isForwardablePath([id, revision])) {
        return dotSegmentProblem();
    }

    const canonical = COMPONENT_ID.test(id);
    const enabled = componentPagesEnabled();
    const parsedRevision = savedRevision(revision);
    const query = req.nextUrl.searchParams;

    if (enabled && canonical) {
        if (
            parsedRevision === undefined ||
            query.get('format') !== 'csv' ||
            !['true', 'false'].includes(query.get('bundle') ?? '') ||
            [...query.keys()].some((key) => key !== 'format' && key !== 'bundle') ||
            query.size !== 2
        ) {
            return requestInvalidProblem('A component download takes CSV or its version bundle.');
        }

        if (query.get('bundle') === 'true') {
            return new Response(null, {
                status: 307,
                headers: { Location: componentBundleHref(id, parsedRevision) },
            });
        }

        return forward(req, {
            surface: 'api',
            target: new URL(componentCsvHref(id, parsedRevision), searchApiBase()).href,
            unreachable: 'The component data is unreachable.',
            sessionUser: async () => (await getUser())?.id ?? null,
            visitorToken,
        });
    }

    if (enabled) {
        if (!LEGACY_CARD_ID.test(id)) return notFoundProblem(req.nextUrl.pathname);

        const format = query.get('format') ?? 'csv';
        const bundle = query.get('bundle') ?? 'true';

        if (
            parsedRevision === undefined ||
            !['csv', 'xlsx', 'parquet'].includes(format) ||
            !['true', 'false'].includes(bundle) ||
            query.size !== Number(query.has('format')) + Number(query.has('bundle'))
        ) {
            return requestInvalidProblem(
                'A saved card download needs a revision, format and bundle.',
            );
        }

        const params = new URLSearchParams({ revision: String(parsedRevision), format, bundle });

        return forwardSavedCard(req, {
            target: new URL(`${legacyDrawingDataPath(id)}?${params}`, searchApiBase()).href,
            unreachable: 'The saved card data is unreachable.',
        });
    }

    return forward(req, {
        surface: 'api',
        target: componentDataTarget(searchApiBase(), id, revision, req.nextUrl.search),
        unreachable: 'The Presentation API is unreachable.',
    });
};
