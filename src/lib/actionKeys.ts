import { uuid } from './uuid.ts';

/**
 * The idempotency keys of one screen's submits, by slot: the key a slot's
 * first try makes goes out again on every retry, until `forget` drops it. A
 * new share is a new slot, or the same slot of a newly opened dialog, so it
 * gets a key of its own.
 */
export type ActionKeys = {
    of: (slot: string) => string;
    forget: (slot: string) => void;
};

export const actionKeys = (): ActionKeys => {
    const keys = new Map<string, string>();

    return {
        of: (slot) => {
            const key = keys.get(slot) ?? uuid();

            keys.set(slot, key);

            return key;
        },
        forget: (slot) => {
            keys.delete(slot);
        },
    };
};
