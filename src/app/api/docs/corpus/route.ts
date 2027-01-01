import { createDocsCorpusHandler } from '@/lib/docs/source/corpusStatus';
import { docsCorpusStatus } from '@/lib/docs/source/source';

// For the uptime check. A call inside the pointer's check interval reads no bucket object.
export const dynamic = 'force-dynamic';

export const GET = createDocsCorpusHandler(docsCorpusStatus);
