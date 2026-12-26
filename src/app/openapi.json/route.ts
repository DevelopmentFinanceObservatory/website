import type { NextRequest } from 'next/server';

import { forwardV2 } from '@/lib/proxy/v2';

export const GET = (request: NextRequest) => forwardV2(request, ['openapi.json']);
