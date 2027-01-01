import 'server-only';

import { refuseCrossOrigin } from '../apiKeys/sameOrigin.ts';
import { type AdminCandidate, adminFrom } from '../apiKeys/settings.ts';
import { problem } from '../proxy/problem.ts';

/**
 * Who may call the handlers behind /api/library. A route handler is a request anyone can send, so
 * each call runs `gate` itself. Everyone but an admin gets the same 404, signed out included, so
 * the routes do not say who may publish.
 */

export const NO_STORE = { 'Cache-Control': 'no-store' };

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

export const libraryAdminOf = async (user: UserLookup): Promise<LibraryAdmin | null> =>
    adminFrom(await user(), process.env.ADMIN_EMAILS);

/** 403 `cross_origin` for a mutating request from another site, else 404 for a non-admin. */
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
