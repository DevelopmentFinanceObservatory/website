import { headers } from 'next/headers';
import { cache } from 'react';

import { auth } from '@/lib/auth/auth';

/** Cached per request, so a page and its data loaders share one lookup. */
export const getSession = cache(async () => auth.api.getSession({ headers: await headers() }));

export const getUser = async () => (await getSession())?.user ?? null;
