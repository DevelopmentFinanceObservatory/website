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

/**
 * The Library bound to the request at hand: the signed-in admin, what the
 * viewer sees, and the real dependencies the handlers in ./admin.ts take.
 */

/** The signed-in user if they are one of the Library's publishers, else
 *  null (./access.ts, `libraryAdminOf`). */
export const libraryAdmin = (): Promise<LibraryAdmin | null> => libraryAdminOf(getUser);

/**
 * Who sees the Library's pages: everyone while LIBRARY_ENABLED is on
 * (`open`), its admins alone while it is off (`preview`, which search
 * engines are told not to index), and nobody else (`null`, answered with the
 * site's 404).
 */
export const libraryView = async (): Promise<LibraryView> => {
    const enabled = libraryEnabled();

    // An open Library needs no admin lookup.
    return libraryViewOf(enabled, !enabled && (await libraryAdmin()) !== null);
};

/** What the route handlers behind /api/library pass ./admin.ts. */
export const libraryAdminDeps: LibraryAdminDeps = {
    user: getUser,
    store,
    shares: sharesBackendFor,
    keepForCleanup: keepShareForCleanup,
    expireTag: (tag) => revalidateTag(tag, { expire: 0 }),
    expirePath: (path) => revalidatePath(path),
    after,
};
