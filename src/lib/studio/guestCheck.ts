/** Where the bot check of a guest's visit to Studio stands. `none` is a page
 *  that needs no check, `limited` the day's guest sessions of the network used
 *  up, and `off` a deployment with no site key. */
export type GuestCheckStatus = 'none' | 'pending' | 'passed' | 'failed' | 'limited' | 'off';

type GuestCheck = { status: GuestCheckStatus; attempt: number };

const NONE: GuestCheck = { status: 'none', attempt: 0 };
let check = NONE;
const listeners = new Set<() => void>();

export const readGuestCheck = (): GuestCheck => check;
export const noGuestCheck = (): GuestCheck => NONE;

export const subscribeGuestCheck = (listener: () => void) => {
    listeners.add(listener);

    return () => {
        listeners.delete(listener);
    };
};

const set = (next: GuestCheck) => {
    check = next;
    listeners.forEach((listener) => listener());
};

export const setGuestCheck = (status: GuestCheckStatus) => set({ ...check, status });
export const retryGuestCheck = () => set({ status: 'pending', attempt: check.attempt + 1 });

/** Whether the check ended without the guest access a question needs. */
export const guestCheckBlocks = ({ status }: GuestCheck): boolean =>
    status === 'failed' || status === 'limited' || status === 'off';

/** Whether a question may be sent without waiting for the check. */
export const guestCheckClear = ({ status }: GuestCheck): boolean =>
    status === 'none' || status === 'passed';

/** Waits while the check runs, then says whether a question may be sent.
 *  Rejects with an AbortError when `signal` aborts first. */
export const guestCheckEnd = (signal?: AbortSignal): Promise<boolean> =>
    new Promise((resolve, reject) => {
        const stop = () => {
            unsubscribe();
            signal?.removeEventListener('abort', onAbort);
        };
        const onAbort = () => {
            stop();
            reject(new DOMException('The wait was aborted.', 'AbortError'));
        };
        const onChange = () => {
            if (check.status === 'pending') return;

            stop();
            resolve(guestCheckClear(check));
        };
        const unsubscribe = subscribeGuestCheck(onChange);

        if (signal?.aborted) {
            onAbort();
            return;
        }

        signal?.addEventListener('abort', onAbort);
        onChange();
    });
