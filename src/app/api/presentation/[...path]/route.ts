import { notFoundProblem } from '@/lib/proxy/problem';
import { legacyApi } from '@/lib/proxy/sunset';

const legacy = legacyApi((req) => notFoundProblem(req.nextUrl.pathname));

export const GET = legacy;
export const POST = legacy;
export const PUT = legacy;
export const PATCH = legacy;
export const DELETE = legacy;
export const OPTIONS = legacy;
