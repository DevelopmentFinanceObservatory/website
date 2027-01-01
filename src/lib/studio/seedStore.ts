/**
 * Seeds on their way from the search page to Studio. They can be too large for a URL, so the search
 * page writes them to `sessionStorage` under a random token and puts the token in `/studio`'s
 * `seed` parameter. A storage failure on either side counts as no seeds, and Studio opens on the
 * question alone.
 */

import { uuid } from '../uuid.ts';
import type { Seed } from './wire.ts';

type SeedStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem' | 'key' | 'length'>;

// Both functions take the storage through a getter, called inside their `try`: reading
// `window.sessionStorage` itself throws where storage is disabled.

const KEY_PREFIX = 'studio-seed:';

/**
 * Seeds an earlier handoff left unread are cleared first, so they do not use up the tab's quota.
 */
export const writeSeeds = (storage: () => SeedStorage, seeds: Seed[]): string | null => {
    if (seeds.length === 0) {
        return null;
    }

    try {
        const store = storage();
        const stale = Array.from({ length: store.length }, (_, index) => store.key(index));

        for (const key of stale) {
            if (key?.startsWith(KEY_PREFIX)) {
                store.removeItem(key);
            }
        }

        const token = uuid();

        store.setItem(KEY_PREFIX + token, JSON.stringify(seeds));

        return token;
    } catch {
        return null;
    }
};

export const takeSeeds = (storage: () => SeedStorage, token: string): Seed[] | null => {
    try {
        const store = storage();
        const stored = store.getItem(KEY_PREFIX + token);

        store.removeItem(KEY_PREFIX + token);

        const seeds: unknown = stored ? JSON.parse(stored) : null;

        return Array.isArray(seeds) && seeds.length > 0 ? (seeds as Seed[]) : null;
    } catch {
        return null;
    }
};
