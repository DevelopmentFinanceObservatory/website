/**
 * A guest's Studio session on its way through the sign-in (QA-58).
 *
 * A signed-out canvas is never saved — the history endpoints want an
 * account — so the navigation to /login used to end it. The page stashes
 * the same snapshot it would have saved in `sessionStorage` on the way out,
 * and Studio takes it back when it next mounts with an account behind it.
 *
 * `sessionStorage`, not local: the snapshot belongs to this tab's visit and
 * the OAuth round trip stays in it. A write that cannot happen (quota, a
 * canvas too large, storage disabled) leaves the session where it was —
 * lost, as before, never an error in front of the reader.
 */

import type { SavedConversation } from '../chat/history.ts';
import { withoutExpiry } from '../chat/widgets.ts';
import { asRecord } from '../asRecord.ts';
import type { HeldPause } from './plan.ts';

type StashStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

// The storage comes through a getter, called inside the `try`: reading
// `window.sessionStorage` itself throws where storage is disabled.

const KEY = 'studio-guest-session';
// Names the session a guest chose to sign in for, with the plan or question
// it waited on. The stash alone reopens for an account, and this lets it
// reopen for the guest who comes back without signing in.
const ASIDE_KEY = 'studio-guest-aside';

/** Lets the stash of session `id` reopen once for the same guest
 *  (returnGuestSession). */
export const putGuestSessionAside = (
    storage: () => StashStorage,
    id: string,
    pause: HeldPause | null,
): void => {
    try {
        storage().setItem(ASIDE_KEY, JSON.stringify({ id, pause }));
    } catch {
        // The stash still reopens for an account.
    }
};

/** Keep `saved` for the trip through sign-in. A null snapshot (nothing
 *  asked yet) clears whatever an earlier one left, unless the guest put it
 *  aside. */
export const stashGuestSession = (
    storage: () => StashStorage,
    saved: SavedConversation | null,
): void => {
    try {
        const store = storage();

        if (!saved) {
            if (!store.getItem(ASIDE_KEY)) store.removeItem(KEY);

            return;
        }

        store.setItem(KEY, JSON.stringify(saved));
    } catch {
        // The session stays where it is. Nothing else to do.
    }
};

// The account takes over the guest's components and keeps their data, so a
// card taken back says nothing of when its data would have gone.
const keptByAccount = (saved: SavedConversation): SavedConversation =>
    Array.isArray(saved.widgets) ? { ...saved, widgets: saved.widgets.map(withoutExpiry) } : saved;

// The stashed session, removed as it is read with what put it aside, or null
// when there is none worth reopening.
const takeStash = (storage: () => StashStorage): SavedConversation | null => {
    try {
        const store = storage();
        const stored = store.getItem(KEY);

        store.removeItem(KEY);
        store.removeItem(ASIDE_KEY);

        const saved: unknown = stored ? JSON.parse(stored) : null;

        return saved &&
            typeof saved === 'object' &&
            typeof (saved as SavedConversation).id === 'string' &&
            Array.isArray((saved as SavedConversation).messages) &&
            (saved as SavedConversation).messages.length > 0
            ? (saved as SavedConversation)
            : null;
    } catch {
        return null;
    }
};

/** The stashed session for the account that signed in, once. */
export const takeGuestSession = (storage: () => StashStorage): SavedConversation | null => {
    const saved = takeStash(storage);

    return saved && keptByAccount(saved);
};

/** The session a guest put aside, once, for the same guest, with what it
 *  waited on. Null when the stash is of another session, or none was put
 *  aside: a guest's plain reload reopens nothing. */
export const returnGuestSession = (
    storage: () => StashStorage,
): { saved: SavedConversation; pause: HeldPause | null } | null => {
    try {
        const aside = asRecord(JSON.parse(storage().getItem(ASIDE_KEY) ?? 'null'));

        if (!aside) return null;

        const saved = takeStash(storage);

        // This page wrote the pause (putGuestSessionAside).
        return saved && saved.id === aside.id
            ? { saved, pause: (aside.pause as HeldPause | null | undefined) ?? null }
            : null;
    } catch {
        return null;
    }
};
