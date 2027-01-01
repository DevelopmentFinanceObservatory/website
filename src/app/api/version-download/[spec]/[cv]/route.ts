import type { NextRequest } from 'next/server';

import { requestInvalidProblem } from '@/lib/proxy/problem';
import { versionDownloadResponse } from '@/lib/proxy/versionDownload';
import { downloadAllowance, readHistoricalVersionDownload } from '@/lib/search/storedFile';
import { SPEC_SHAPE, VERSION_SHAPE } from '@/lib/search/versionLink';

// A bundle prints this path, so it must not change. It redirects to the version's bundle, or to its
// CSV when it has none. The request log reads the tier from the allowance headers.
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
        allowance.headers,
        readHistoricalVersionDownload,
    );
};
