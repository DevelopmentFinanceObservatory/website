import type { NextRequest } from 'next/server';

import { requestInvalidProblem } from '@/lib/proxy/problem';
import { versionDownloadResponse } from '@/lib/proxy/versionDownload';
import { downloadAllowance, readHistoricalVersionDownload } from '@/lib/search/storedFile';
import { SPEC_SHAPE, VERSION_SHAPE } from '@/lib/search/versionLink';

// GET /api/version-download/<spec>/<cv> → 302 to the version's stored file.
// A bundle prints this path, which does not change; the route reads the
// version's facts at click time and redirects to its bundle, or to its CSV
// when it has none (serveVersionDownload). Refusals are problem documents
// (src/lib/proxy/problem): 404 when the API serves no such version or the
// version lists no file to offer; 410 `version_withdrawn` when its data was
// withdrawn; 429 past the `api` allowance, with the
// allowance headers and Retry-After, or past the visitor's own at dfo-apis;
// 401 `unauthenticated` for a build only a signed-in visitor may make; 502 when
// the version read fails. Every
// response after the count carries the allowance headers, so the request log
// records its tier.
export const GET = async (
    req: NextRequest,
    { params }: { params: Promise<{ spec: string; cv: string }> },
) => {
    const allowance = await downloadAllowance(req);

    if (allowance.refusal) {
        return allowance.refusal;
    }

    const { spec, cv } = await params;

    if (!SPEC_SHAPE.test(spec) || !VERSION_SHAPE.test(cv)) {
        return requestInvalidProblem(
            'The spec or content version is not a valid reference.',
            undefined,
            allowance.headers,
        );
    }

    return versionDownloadResponse(
        req,
        { specId: spec, contentVersion: cv },
        readHistoricalVersionDownload,
        allowance.headers,
    );
};
