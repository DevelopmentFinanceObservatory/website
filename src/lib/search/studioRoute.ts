import { guestPromptsUsed } from '../studio/promptAllowance.ts';

/** `out_of_prompts` offers Studio in place of a move, to a guest with no free prompt left. */
export type RouteMove = 'auto' | 'offer' | 'out_of_prompts';

/** What kept the reader on the data search: the move's "Stay on Get Data" button, Escape during the
 *  move's hold, or the out-of-prompts card's data action. */
export type RouteStayTrigger = 'button' | 'escape' | 'out_of_prompts';

/** 0 for a signed-in reader, and 0 when the browser blocks storage, since the proxy still meters
 *  the guest's allowance. */
export function guestPromptsSeen({
    guest,
    storage,
}: {
    guest: boolean;
    storage: () => Pick<Storage, 'getItem'>;
}): number {
    if (!guest) {
        return 0;
    }

    try {
        return guestPromptsUsed(storage());
    } catch {
        return 0;
    }
}

/** A session read that failed counts as a guest, so the page renders when auth is down. */
export async function visitorIsGuest(readSession: () => Promise<unknown>): Promise<boolean> {
    try {
        return !(await readSession());
    } catch (error) {
        console.error('data: the session read failed, so the page renders for a guest', error);

        return true;
    }
}
