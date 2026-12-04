import { llmsFullAll } from '@/lib/docs/llms/build';
import { docsRoute, textResponse } from '@/lib/docs/llms/log';
import { servedApiFolder, servedApiOperations } from '@/lib/docs/reference/served';
import { docsCorpus } from '@/lib/docs/source/source';

// Dynamic so each read reaches the request log.
export const dynamic = 'force-dynamic';

export const GET = docsRoute(async (request: Request) =>
    textResponse(
        request,
        llmsFullAll(await docsCorpus(), await servedApiOperations(), servedApiFolder()),
    ),
);
