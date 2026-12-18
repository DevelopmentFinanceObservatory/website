import 'server-only';

import { GUEST_COOKIE, GUEST_MAX_AGE, guestSubject } from '../tokens/guest';
import {
    ComponentAccountError,
    componentAccountsEnabled,
    syncComponentAccount,
} from './componentAccounts';

/**
 * A guest's pages move to the account that signs in on their browser. A move
 * that does not finish is kept in a signed cookie holding the pair of user
 * and guest, and is tried again when that user reads their session. Each pair
 * has a cookie of its own, named after the guest, so responses that cross
 * cannot overwrite another pair.
 */
const MOVE_COOKIE_PREFIX = 'dfo_guest_move_';
const MOVE_COOKIE = /^dfo_guest_move_(guest_[a-z2-7]{26})$/;
// A session read waits on the moves, so each gets one short attempt.
const SESSION_READ = { attempts: 1, timeoutMs: 2_000 };
// The API refuses the pair for good: the account or the guest is inactive.
const PERMANENT = new Set([403, 404, 410]);

type Move = { user: string; guest: string };

type CookieOptions = {
    httpOnly: boolean;
    sameSite: 'lax';
    secure: boolean;
    path: string;
    maxAge: number;
};

/** The parts of a Better Auth hook context the moves use. */
type HookContext = {
    headers?: Headers;
    request?: Request;
    context: { secret: string };
    getSignedCookie: (name: string, secret: string) => Promise<string | false | null | undefined>;
    setSignedCookie: (
        name: string,
        value: string,
        secret: string,
        options: CookieOptions,
    ) => Promise<unknown>;
    setCookie: (name: string, value: string, options: CookieOptions) => unknown;
};

const cookieNames = (headers: Headers): string[] =>
    (headers.get('cookie') ?? '').split(';').map((part) => part.split('=', 1)[0]!.trim());

/** The pair a verified move cookie holds, or null when it has expired or is
 *  not the pair of the guest its name carries. */
const moveOf = (signed: string | false | null | undefined, guest: string): Move | null => {
    if (!signed) return null;

    try {
        const [user, subject, expires]: unknown[] = JSON.parse(signed);

        return typeof user === 'string' &&
            subject === guest &&
            typeof expires === 'number' &&
            expires > Date.now()
            ? { user, guest }
            : null;
    } catch {
        return null;
    }
};

/**
 * Moves the pages of the guests paired with `user`. A sign-in also pairs the
 * user with the browser's current guest and always clears the guest cookie,
 * so the next person to sign in there cannot take that guest. While
 * V2_COMPONENT_ACCOUNTS_ENABLED is off, the pair is only kept.
 */
export const settleGuestMoves = async (
    ctx: HookContext,
    { user, signIn }: { user: string; signIn: boolean },
): Promise<void> => {
    const { headers, request } = ctx;

    if (!headers || !request) return;

    const names = cookieNames(headers);
    const options = {
        httpOnly: true,
        sameSite: 'lax' as const,
        secure: new URL(request.url).protocol === 'https:' || process.env.NODE_ENV === 'production',
        path: '/',
    };
    const keep = ({ guest }: Move) =>
        ctx.setSignedCookie(
            `${MOVE_COOKIE_PREFIX}${guest}`,
            JSON.stringify([user, guest, Date.now() + GUEST_MAX_AGE * 1000]),
            ctx.context.secret,
            { ...options, maxAge: GUEST_MAX_AGE },
        );
    const forget = (name: string) => ctx.setCookie(name, '', { ...options, maxAge: 0 });

    const kept: Move[] = [];

    for (const name of names) {
        const guest = MOVE_COOKIE.exec(name)?.[1];
        const move = guest
            ? moveOf(await ctx.getSignedCookie(name, ctx.context.secret), guest)
            : null;

        if (move) kept.push(move);
    }

    let current: Move | null = null;

    if (signIn && names.includes(GUEST_COOKIE)) {
        const guest = guestSubject(headers);

        // A guest already paired belongs to the user it was paired with.
        if (guest && !kept.some((move) => move.guest === guest)) current = { user, guest };

        forget(GUEST_COOKIE);
    }

    if (!componentAccountsEnabled()) {
        if (current) await keep(current);

        return;
    }

    const own = kept.filter((move) => move.user === user);

    await Promise.all(
        [...own, ...(current ? [current] : [])].map(async (move) => {
            try {
                await syncComponentAccount(
                    { kind: 'move-guest', userId: user, guest: move.guest },
                    signIn ? {} : SESSION_READ,
                );
            } catch (error) {
                const status = error instanceof ComponentAccountError ? error.status : undefined;
                const dropped = status !== undefined && PERMANENT.has(status);

                console.warn('auth: a guest component move did not finish', { status, dropped });

                if (!dropped) {
                    if (move === current) await keep(move);

                    return;
                }
            }

            if (move !== current) forget(`${MOVE_COOKIE_PREFIX}${move.guest}`);
        }),
    );
};
