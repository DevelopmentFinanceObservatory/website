import { createDocsCorpusHandler } from '@/lib/docs/source/corpusStatus';
import { docsCorpusStatus } from '@/lib/docs/source/source';

// GET /api/docs/corpus → { live_version, pointer_version, fallback }, for the
// uptime check (src/lib/docs/source/corpusStatus.ts). The proxy matcher skips
// /api, and the route counts nothing against any allowance: a call inside the
// pointer's check interval reads no bucket object.
export const dynamic = 'force-dynamic';

export const GET = createDocsCorpusHandler(docsCorpusStatus);
