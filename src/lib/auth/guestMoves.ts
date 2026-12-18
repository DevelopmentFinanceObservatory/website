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
 * cannot overwrite another pair. A pair is kept until its move finishes, its
 * cookie expires, or MAX_PENDING newer pairs hold the browser's cookies.
 */
const MOVE_COOKIE_PREFIX = 'dfo_guest_move_';
const MOVE_COOKIE = /^dfo_guest_move_(guest_[a-z2-7]{26})$/;
// A session read waits on the moves, so each gets one short attempt.
const SESSION_READ = { attempts: 1, timeoutMs: 2_000 };
// Each cookie is about 200 bytes, and Node refuses a request whose headers
// pass 16 KB.
const MAX_PENDING = 20;
// The API's codes that end a move early: the account or the guest is inactive
// for good. Any other answer can come from a fault on the service's side, such
// as a 403 for a missing grant or a 404 for a route that is not mounted.
const PERMANENT_CODES: ReadonlySet<string> = new Set(['subject_inactive']);

type Move = { user: string; guest: string; expires: number };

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
            ? { user, guest, expires }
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
    const forget = (name: string) => ctx.setCookie(name, '', { ...options, maxAge: 0 });

    // A cookie that does not verify counts as the oldest towards the bound.
    const pending: { name: string; expires: number; move: Move | null }[] = [];

    for (const name of names) {
        const guest = MOVE_COOKIE.exec(name)?.[1];

        if (guest) {
            const move = moveOf(await ctx.getSignedCookie(name, ctx.context.secret), guest);

            pending.push({ name, expires: move?.expires ?? 0, move });
        }
    }

    let current: Move | null = null;

    if (signIn && names.includes(GUEST_COOKIE)) {
        const guest = guestSubject(headers);

        // A guest already paired belongs to the user it was paired with.
        if (guest && !pending.some(({ move }) => move?.guest === guest)) {
            current = { user, guest, expires: Date.now() + GUEST_MAX_AGE * 1000 };
        }

        forget(GUEST_COOKIE);
    }

    const own = pending.flatMap(({ move }) => (move?.user === user ? [move] : []));
    const ended = new Set<string>();

    if (componentAccountsEnabled()) {
        await Promise.all(
            [...(current ? [current] : []), ...own].map(async ({ guest }) => {
                try {
                    await syncComponentAccount(
                        { kind: 'move-guest', userId: user, guest },
                        signIn ? {} : SESSION_READ,
                    );
                    ended.add(guest);
                } catch (error) {
                    const { status, code } =
                        error instanceof ComponentAccountError
                            ? error
                            : { status: undefined, code: undefined };
                    const dropped = code !== undefined && PERMANENT_CODES.has(code);

                    console.warn('auth: a guest component move did not finish', {
                        status,
                        code,
                        dropped,
                    });

                    if (dropped) ended.add(guest);
                }
            }),
        );
    }

    const isEnded = (move: Move | null) => move !== null && ended.has(move.guest);

    for (const { name, move } of pending) {
        if (isEnded(move)) forget(name);
    }

    const kept = pending.filter(({ move }) => !isEnded(move));

    if (current && !isEnded(current)) {
        const name = `${MOVE_COOKIE_PREFIX}${current.guest}`;

        await ctx.setSignedCookie(
            name,
            JSON.stringify([current.user, current.guest, current.expires]),
            ctx.context.secret,
            { ...options, maxAge: GUEST_MAX_AGE },
        );
        kept.unshift({ name, expires: current.expires, move: current });
    }

    const surplus = kept.toSorted((a, b) => b.expires - a.expires).slice(MAX_PENDING);

    if (surplus.length > 0) {
        console.warn('auth: the oldest pending guest moves were dropped', {
            count: surplus.length,
        });
        surplus.forEach(({ name }) => forget(name));
    }
};
