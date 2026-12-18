import { NextRequest } from 'next/server';

import { forwardDatasets } from '@/lib/proxy/datasetReads';
import { dotSegmentProblem } from '@/lib/proxy/problem';
import { forwardablePath } from '@/lib/proxy/surfaces';
import { legacyApi } from '@/lib/proxy/sunset';
import { searchApiBase } from '@/lib/searchApi';

// The Datasets API's document routes, mirrored 1:1 under the site's domain
// (see src/lib/proxy/forward), with the read routes cached, followed to
// storage and open to any origin without a key (src/lib/proxy/datasetReads), each counted
// on the `datasets` allowance (src/lib/proxy/rateLimit); the mint door itself
// is ../route.ts.
const proxy = (req: NextRequest, { params }: { params: Promise<{ path: string[] }> }) =>
    params.then(({ path }) => {
        const rest = forwardablePath(path);

        if (rest === undefined) {
            return dotSegmentProblem();
        }

        return forwardDatasets(req, {
            segments: path,
            surface: 'datasets',
            target: `${searchApiBase()}/api/datasets${rest}${req.nextUrl.search}`,
            unreachable: 'The Datasets API is unreachable.',
        });
    });

const legacy = legacyApi(proxy);

export const GET = legacy;
export const POST = legacy;
export const PUT = legacy;
export const DELETE = legacy;
export const OPTIONS = legacy;
