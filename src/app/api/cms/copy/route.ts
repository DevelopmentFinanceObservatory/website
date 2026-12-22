import { createCmsCopyHandler } from '@/lib/cms/copyStatus';
import { cmsCopyStatus } from '@/lib/cms/loader';

// GET /api/cms/copy → where this instance's copy came from, when Sanity was
// last read, and the documents refused, for the uptime check
// (src/lib/cms/copyStatus.ts). The proxy matcher skips /api. A call inside the
// read interval reads nothing from Sanity, and a call past it makes the read
// that a page request would.
export const dynamic = 'force-dynamic';

export const GET = createCmsCopyHandler(cmsCopyStatus);
