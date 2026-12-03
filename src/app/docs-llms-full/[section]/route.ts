import { llmsFullSection } from '@/lib/docs/llms/build';
import { textResponse } from '@/lib/docs/llms/log';
import { docsCorpus } from '@/lib/docs/source/source';

// /docs/<section>/llms-full.txt rewrites here (next.config.ts). Dynamic so
// each read reaches the request log.
export const dynamic = 'force-dynamic';

export const GET = async (request: Request, { params }: { params: Promise<{ section: string }> }) =>
    textResponse(request, llmsFullSection(await docsCorpus(), (await params).section));
