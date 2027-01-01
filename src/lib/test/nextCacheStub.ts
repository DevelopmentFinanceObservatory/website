/**
 * The server environment `unstable_cache` (next/cache) expects under `node --test`. Import this
 * module before the module under test: Next reads AsyncLocalStorage off globalThis when its modules
 * load. Like Next, a function that throws stores nothing.
 *
 * `expire` marks every stored entry stale until it is stored again, or with `match` only the
 * entries whose key contains it. `revalidateTag` drops every entry stored under `tag`, as
 * `revalidateTag(tag, { expire: 0 })` does.
 */

import { AsyncLocalStorage } from 'node:async_hooks';

type Entry = { kind: string; data: { body: string }; revalidate: number };

const stored = new Map<string, Entry>();
const stale = new Set<string>();
const tagsOf = new Map<string, readonly string[]>();

Object.assign(globalThis, {
    AsyncLocalStorage,
    __incrementalCache: {
        isOnDemandRevalidate: false,
        generateSimpleCacheKey: async (key: string) => key,
        get: async (key: string) => {
            const value = stored.get(key);

            return value ? { value, isStale: stale.has(key) } : null;
        },
        set: async (key: string, value: Entry, context?: { tags?: readonly string[] }) => {
            stored.set(key, value);
            stale.delete(key);
            tagsOf.set(key, context?.tags ?? []);
        },
    },
});

export const nextCache = {
    stored,
    clear: () => {
        stored.clear();
        stale.clear();
        tagsOf.clear();
    },
    expire: (match?: string) => {
        for (const key of stored.keys()) {
            if (match === undefined || key.includes(match)) {
                stale.add(key);
            }
        }
    },
    revalidateTag: (tag: string) => {
        for (const [key, tags] of tagsOf) {
            if (tags.includes(tag)) {
                stored.delete(key);
                stale.delete(key);
                tagsOf.delete(key);
            }
        }
    },
};
