import type { NextRequest } from 'next/server';

import { forwardCitation } from '@/lib/proxy/v2';

// The data link of a cited version, as dfo-apis answers it (src/lib/proxy/v2).
const proxy = (req: NextRequest, { params }: { params: Promise<{ cv: string }> }) =>
    params.then(({ cv }) => forwardCitation(req, [cv, 'data']));

export const GET = proxy;
export const HEAD = proxy;
export const OPTIONS = proxy;
