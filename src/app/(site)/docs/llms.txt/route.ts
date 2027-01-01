import { llmsIndex } from '@/lib/docs/llms/build';
import { docsRoute, textResponse } from '@/lib/docs/llms/log';
import { servedApiOperations } from '@/lib/docs/reference/served';
import { docsCorpus } from '@/lib/docs/source/source';

// Agents also ask for /llms.txt under /docs. Dynamic so each read reaches the request log.
export const dynamic = 'force-dynamic';

export const GET = docsRoute(async (request: Request) =>
    textResponse(request, llmsIndex(await docsCorpus(), await servedApiOperations())),
);
