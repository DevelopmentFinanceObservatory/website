import { uuid } from './uuid.ts';

/**
 * Every retry sends the key of the slot's first try, until `forget` drops it. A new share needs a
 * new slot or a newly opened dialog.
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
