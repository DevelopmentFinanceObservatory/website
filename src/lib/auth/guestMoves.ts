import 'server-only';

import { and, isNull, sql } from 'drizzle-orm';

import { guestMove, user as userTable } from '../../../db/schema';
import { unfenced } from '../chat/shareTokens';
import { GUEST_COOKIE, guestSubject } from '../tokens/guest';
import { settlePendingMoves, type ServedDb } from './componentAccounts';

// A session read waits on the moves, so each gets one short attempt.
const SESSION_READ = { attempts: 1, timeoutMs: 2_000 };

type CookieOptions = {
    httpOnly: boolean;
    sameSite: 'lax';
    secure: boolean;
    path: string;
    maxAge: number;
};

type HookContext = {
    headers?: Headers;
    request?: Request;
    setCookie: (name: string, value: string, options: CookieOptions) => unknown;
};

const hasGuestCookie = (headers: Headers): boolean =>
    (headers.get('cookie') ?? '')
        .split(';')
        .some((part) => part.trim().startsWith(`${GUEST_COOKIE}=`));

/**
 * A guest already paired stays with its first account. False when the account or its components are
 * being or have been deleted. The insert reads the user row `FOR SHARE`, so a move either commits
 * before a deletion's fence, and the deletion settles it, or is refused.
 */
const recordGuestMove = async (db: ServedDb, guest: string, userId: string): Promise<boolean> => {
    const recorded = await db
        .insert(guestMove)
        .select((qb) =>
            qb
                .select({ guest: sql<string>`${guest}`.as('guest'), userId: userTable.id })
                .from(userTable)
                .where(and(unfenced(userId), isNull(userTable.componentsDeletedAt)))
                .for('share'),
        )
        // Changes nothing, and returns the row that `do nothing` would leave out.
        .onConflictDoUpdate({ target: guestMove.guest, set: { guest } })
        .returning({ guest: guestMove.guest });

    return recorded.length > 0;
};

/**
 * The sign-in clears the guest cookie, so the next person to sign in there cannot take that guest.
 * A record that cannot be written fails the sign-in with the cookie in place. Every recorded move
 * is tried again at each session read until dfo-apis ends it.
 */
export const settleGuestMoves = async (
    ctx: HookContext,
    db: ServedDb,
    { user, signIn }: { user: string; signIn: boolean },
): Promise<void> => {
    const { headers, request } = ctx;

    if (!headers || !request) return;

    if (signIn && hasGuestCookie(headers)) {
        const guest = guestSubject(headers);

        // A cookie that does not verify names no guest, and goes too.
        if (!guest || (await recordGuestMove(db, guest, user))) {
            ctx.setCookie(GUEST_COOKIE, '', {
                httpOnly: true,
                sameSite: 'lax',
                secure:
                    new URL(request.url).protocol === 'https:' ||
                    process.env.NODE_ENV === 'production',
                path: '/',
                maxAge: 0,
            });
        }
    }

    try {
        await settlePendingMoves(db, user, signIn ? {} : SESSION_READ);
    } catch (error) {
        // The moves stay recorded, and the session is good without them.
        console.error('auth: the pending guest moves could not be read or cleared', {
            cause: String(error),
        });
    }
};
