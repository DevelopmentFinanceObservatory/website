import { notFound } from 'next/navigation.js';

import { legacyApi } from '@/lib/proxy/sunset';

const legacy = legacyApi(() => notFound());

export const GET = legacy;
export const POST = legacy;
export const PUT = legacy;
export const PATCH = legacy;
export const DELETE = legacy;
export const OPTIONS = legacy;
