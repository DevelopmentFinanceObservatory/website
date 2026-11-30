import 'server-only';

import { refuseCrossOrigin } from '../apiKeys/sameOrigin.ts';
import { type AdminCandidate, adminFrom } from '../apiKeys/settings.ts';
import { problem } from '../proxy/problem.ts';

/**
 * Who may call the handlers behind /api/library (./admin.ts). A route
 * handler is a request anyone can send, so each call runs `gate` itself. A
 * mutating one (publish, edit, remove, replace, a new topic) must come from a
 * page of this site (lib/apiKeys/sameOrigin), and every one must be an
 * admin's (lib/apiKeys/settings.isAdmin, a verified email on ADMIN_EMAILS).
 * Everyone else, signed out included, gets the same 404, so the routes do not
 * say who may publish.
 */

export const NO_STORE = { 'Cache-Control': 'no-store' };

/** The signed-in user, or null (`getUser`). */
export type UserLookup = () => Promise<AdminCandidate | null>;

export type LibraryAdmin = { id: string; email: string };

export const notFound = (): Response =>
    problem({
        status: 404,
        code: 'not_found',
        detail: 'Not found.',
        retryable: false,
        headers: NO_STORE,
    });

/** The Library's publisher among `user`, or null. One list covers
 *  publishing, editing, deleting and adding topics. */
export const libraryAdminOf = async (user: UserLookup): Promise<LibraryAdmin | null> =>
    adminFrom(await user(), process.env.ADMIN_EMAILS);

/** The admin behind `request`, or the refusal to send: 403 `cross_origin`
 *  for a mutating request from another site, else 404 for anyone who is not
 *  an admin. */
export const gate = async (
    request: Request,
    mutating: boolean,
    user: UserLookup,
): Promise<
    { admin: LibraryAdmin; refusal?: undefined } | { admin?: undefined; refusal: Response }
> => {
    const crossOrigin = mutating ? refuseCrossOrigin(request) : null;

    if (crossOrigin) {
        return { refusal: crossOrigin };
    }

    const admin = await libraryAdminOf(user);

    return admin ? { admin } : { refusal: notFound() };
};
