import 'server-only';

import { revalidatePath, revalidateTag } from 'next/cache';
import { after } from 'next/server';

import { getUser } from '@/lib/auth/session';
import { keepShareForCleanup, sharesBackendFor } from '@/lib/chat/shareStore';

import { type LibraryAdmin, libraryAdminOf } from './access';
import type { LibraryAdminDeps } from './admin';
import { libraryEnabled } from './enabled';
import * as store from './store';
import { type LibraryView, libraryViewOf } from './switch';

export const libraryAdmin = (): Promise<LibraryAdmin | null> => libraryAdminOf(getUser);

/** Null is answered with the site's 404. Search engines are told not to index a `preview`. */
export const libraryView = async (): Promise<LibraryView> => {
    const enabled = libraryEnabled();

    // An open Library needs no admin lookup.
    return libraryViewOf(enabled, !enabled && (await libraryAdmin()) !== null);
};

export const libraryAdminDeps: LibraryAdminDeps = {
    user: getUser,
    store,
    shares: sharesBackendFor,
    keepForCleanup: keepShareForCleanup,
    expireTag: (tag) => revalidateTag(tag, { expire: 0 }),
    expirePath: (path) => revalidatePath(path),
    after,
};
