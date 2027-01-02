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

// The status that ends the wait, or null once `signal` aborts.
const waitFor = (
    ended: (status: GuestCheckStatus) => boolean,
    signal: AbortSignal,
): Promise<GuestCheckStatus | null> =>
    new Promise((resolve) => {
        const onChange = () => {
            if (!signal.aborted && !ended(check.status)) return;

            unsubscribe();
            signal.removeEventListener('abort', onChange);
            resolve(signal.aborted ? null : check.status);
        };
        const unsubscribe = subscribeGuestCheck(onChange);

        signal.addEventListener('abort', onChange);
        onChange();
    });

/** Waits for the check to pass, through failed ones that are tried again.
 *  False once `signal` aborts or the visitor leaves the Studio. */
export const guestAccess = async (signal: AbortSignal): Promise<boolean> =>
    (await waitFor((status) => status === 'passed' || status === 'none', signal)) === 'passed' &&
    !signal.aborted;

/** Waits until the check is not running, or `signal` aborts. */
export const guestCheckEnd = async (signal: AbortSignal): Promise<void> => {
    await waitFor((status) => status !== 'pending', signal);
};
