import 'server-only';

import { and, isNull, sql } from 'drizzle-orm';

import { guestMove, user as userTable } from '../../../db/schema';
import { unfenced } from '../chat/shareTokens';
import { GUEST_COOKIE, guestSubject } from '../tokens/guest';
import { componentAccountsEnabled, settlePendingMoves, type ServedDb } from './componentAccounts';

// A session read waits on the moves, so each gets one short attempt.
const SESSION_READ = { attempts: 1, timeoutMs: 2_000 };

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
    setCookie: (name: string, value: string, options: CookieOptions) => unknown;
};

const hasGuestCookie = (headers: Headers): boolean =>
    (headers.get('cookie') ?? '')
        .split(';')
        .some((part) => part.trim().startsWith(`${GUEST_COOKIE}=`));

/**
 * Records that `guest`'s components are to move to `userId`. A guest already
 * paired stays with the account it was paired with. False when the account is
 * being deleted or its components are deleted, so it can take no guest.
 *
 * The insert reads the user row `FOR SHARE`, as `putShareToken` does, so a
 * move either commits before a deletion's fence, and the deletion settles it,
 * or is refused.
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
        // Changes nothing, and answers the row a `do nothing` would leave out.
        .onConflictDoUpdate({ target: guestMove.guest, set: { guest } })
        .returning({ guest: guestMove.guest });

    return recorded.length > 0;
};

/**
 * Moves a guest's pages to the account that signs in on their browser. A
 * sign-in records the pair in `guest_move`, then clears the guest cookie, so
 * the next person to sign in there cannot take that guest. A record that
 * cannot be written fails the sign-in with the cookie in place. An account
 * being deleted takes no guest, and the cookie stays.
 *
 * Every move recorded for `user` is then tried, here and at each of their
 * session reads in any browser, until dfo-apis ends it. While
 * V2_COMPONENT_ACCOUNTS_ENABLED is off, the pairs are only kept.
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

    if (!componentAccountsEnabled()) return;

    try {
        await settlePendingMoves(db, user, signIn ? {} : SESSION_READ);
    } catch (error) {
        // The moves stay recorded, and the session is good without them.
        console.error('auth: the pending guest moves could not be read or cleared', {
            cause: String(error),
        });
    }
};
