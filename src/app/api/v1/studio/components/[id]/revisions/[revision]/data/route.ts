import type { NextRequest } from 'next/server';

import { getUser } from '@/lib/auth/session';
import {
    COMPONENT_ID,
    LEGACY_CARD_ID,
    componentCsvHref,
    componentFileHref,
    componentPagesEnabled,
    legacyDrawingDataPath,
    savedRevision,
} from '@/lib/components/paths';
import { forward } from '@/lib/proxy/forward';
import { dotSegmentProblem, notFoundProblem, requestInvalidProblem } from '@/lib/proxy/problem';
import { isForwardablePath } from '@/lib/proxy/surfaces';
import { DATASET_FORMATS } from '@/lib/search/searchClient';
import { BUNDLE_FORMAT } from '@/lib/search/versionRequest';
import { searchApiBase } from '@/lib/searchApi';
import { cardDataOptionsOf, componentDataTarget } from '@/lib/studio/cardDownload';
import { forwardSavedCard } from '@/lib/studio/savedCardProxy';
import { visitorToken } from '@/lib/tokens/visitor';

const FORMATS = DATASET_FORMATS.map(({ id }) => id).join(', ');

// Legacy exports come from the original card revision. A native card has its CSV
// selection, and the bundle, Excel and Parquet files of the version it was drawn on.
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
    const options = cardDataOptionsOf(req.nextUrl.searchParams);

    if (enabled && canonical) {
        if (
            parsedRevision === undefined ||
            !options ||
            (options.bundle && options.format !== BUNDLE_FORMAT)
        ) {
            return requestInvalidProblem(
                `A component download takes a revision and a format (${FORMATS}), with bundle=true for CSV only.`,
            );
        }

        if (options.bundle || options.format !== 'csv') {
            return new Response(null, {
                status: 307,
                headers: {
                    Location: componentFileHref(
                        id,
                        parsedRevision,
                        options.bundle ? undefined : options.format,
                    ),
                },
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

        if (parsedRevision === undefined || !options) {
            return requestInvalidProblem(
                'A saved card download needs a revision, format and bundle.',
            );
        }

        const params = new URLSearchParams({
            revision: String(parsedRevision),
            format: options.format,
            bundle: String(options.bundle),
        });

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
