import { llmsFullAll } from '@/lib/docs/llms/build';
import { docsRoute, textResponse } from '@/lib/docs/llms/log';
import { servedApiOperations } from '@/lib/docs/reference/served';
import { docsCorpus } from '@/lib/docs/source/source';

// /llms-full.txt under /docs, where agents also ask for it. A route of its
// own, so the read logs the path the client asked for. Dynamic so each read
// reaches the request log.
export const dynamic = 'force-dynamic';

export const GET = docsRoute(async (request: Request) =>
    textResponse(request, llmsFullAll(await docsCorpus(), await servedApiOperations())),
);
