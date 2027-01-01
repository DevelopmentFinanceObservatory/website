/**
 * A guest's Studio session on its way through the sign-in. A signed-out canvas is never saved, so
 * the page stashes its snapshot in `sessionStorage` on the way to /login, and Studio takes it back
 * when it next mounts with an account.
 *
 * `sessionStorage`, not local: the snapshot belongs to this tab's visit. A write that fails as the
 * page leaves loses the session without an error, while `Sign in to keep it` writes first and says
 * when it could not (`putGuestSessionAside`).
 */

import type { SavedConversation } from '../chat/history.ts';
import { withoutExpiry } from '../chat/widgets.ts';
import { asRecord } from '../asRecord.ts';
import type { HeldPause } from './plan.ts';

type StashStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

// The storage comes through a getter, called inside the `try`: reading `window.sessionStorage`
// itself throws where storage is disabled.

const KEY = 'studio-guest-session';
// The canvases a guest pressed `Sign in to keep it` on, oldest first. One entry per session, so a
// canvas started before an earlier one came back does not replace it.
const ASIDE_KEY = 'studio-guest-aside';
// A canvas put aside goes after this long, since the tab may be on a shared computer.
export const ASIDE_MS = 30 * 60 * 1000;

type Aside = { at: number; saved: SavedConversation; pause: HeldPause | null };

const isReopenable = (value: unknown): value is SavedConversation => {
    const saved = asRecord(value);

    return (
        typeof saved?.id === 'string' && Array.isArray(saved.messages) && saved.messages.length > 0
    );
};

const writeAsides = (store: StashStorage, asides: Aside[]): void => {
    if (asides.length > 0) store.setItem(ASIDE_KEY, JSON.stringify(asides));
    else store.removeItem(ASIDE_KEY);
};

const readAsides = (store: StashStorage, now: number): Aside[] => {
    const stored = store.getItem(ASIDE_KEY);

    if (stored === null) return [];

    let listed: unknown;

    try {
        listed = JSON.parse(stored);
    } catch {
        listed = null;
    }

    const all = (Array.isArray(listed) ? listed : []) as Aside[];
    const kept = all.filter((aside) => now - aside?.at < ASIDE_MS && isReopenable(aside?.saved));

    if (kept.length !== all.length || kept.length === 0) writeAsides(store, kept);

    return kept;
};

/** False when the browser could not store it, and the page must then not leave. */
export const putGuestSessionAside = (
    storage: () => StashStorage,
    saved: SavedConversation,
    pause: HeldPause | null,
    now = Date.now(),
): boolean => {
    try {
        const store = storage();
        const others = readAsides(store, now).filter((aside) => aside.saved.id !== saved.id);

        writeAsides(store, [...others, { at: now, saved, pause }]);

        return true;
    } catch {
        return false;
    }
};

export const stashGuestSession = (
    storage: () => StashStorage,
    saved: SavedConversation | null,
    now = Date.now(),
): void => {
    try {
        const store = storage();

        // An older canvas never stands in for one that cannot be written.
        store.removeItem(KEY);

        if (!saved) return;

        const asides = readAsides(store, now);

        if (asides.some((aside) => aside.saved.id === saved.id)) {
            writeAsides(
                store,
                asides.map((aside) => (aside.saved.id === saved.id ? { ...aside, saved } : aside)),
            );
        } else {
            store.setItem(KEY, JSON.stringify(saved));
        }
    } catch {}
};

// The account takes over the guest's components and keeps their data, so the cards lose their
// expiry.
const keptByAccount = (saved: SavedConversation): SavedConversation =>
    Array.isArray(saved.widgets) ? { ...saved, widgets: saved.widgets.map(withoutExpiry) } : saved;

export const returnGuestSession = (
    storage: () => StashStorage,
    now = Date.now(),
): Pick<Aside, 'saved' | 'pause'> | null => {
    try {
        const store = storage();
        const asides = readAsides(store, now);
        const last = asides.at(-1);

        if (!last) return null;

        writeAsides(store, asides.slice(0, -1));

        return { saved: last.saved, pause: last.pause };
    } catch {
        return null;
    }
};

export const takeGuestSession = (
    storage: () => StashStorage,
    now = Date.now(),
): SavedConversation | null => {
    try {
        const store = storage();
        const stored = store.getItem(KEY);

        store.removeItem(KEY);

        const left: unknown = stored ? JSON.parse(stored) : null;

        if (isReopenable(left)) return keptByAccount(left);
    } catch {}

    const aside = returnGuestSession(storage, now);

    return aside && keptByAccount(aside.saved);
};
