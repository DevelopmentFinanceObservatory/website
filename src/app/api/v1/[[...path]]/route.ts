import type { NextRequest } from 'next/server';

import { notFoundProblem } from '@/lib/proxy/problem';
import { legacyApi } from '@/lib/proxy/sunset';

// A problem document instead of the HTML 404. Nothing is forwarded, so the APIs the site does not
// publish stay out of reach.
const notFound = legacyApi((req: NextRequest) => notFoundProblem(req.nextUrl.pathname));

export const GET = notFound;
export const POST = notFound;
export const PUT = notFound;
export const PATCH = notFound;
export const DELETE = notFound;
export const OPTIONS = notFound;
