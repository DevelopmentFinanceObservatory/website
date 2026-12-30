/**
 * The search API's Studio route on a Get Data run, and what the page does
 * with it: it moves the reader to Studio on `auto` and shows an inline Studio
 * card on `offer`. v2/run.ts reads the route.
 */

import { guestPromptsUsed } from '../studio/promptAllowance.ts';

/** What the page does with a route: move the reader to Studio (`auto`),
 *  offer it (`offer`), or offer it in place of a move a guest with no free
 *  prompt left would make (`out_of_prompts`), beside a data search of the
 *  same question. */
export type RouteMove = 'auto' | 'offer' | 'out_of_prompts';

/** What kept the reader on the data search of a question the router sent
 *  to Studio: the move's "Stay on Get Data" button, Escape during the
 *  move's hold, or the out-of-prompts card's data action. */
export type RouteStayTrigger = 'button' | 'escape' | 'out_of_prompts';

/** The guest prompt count the move reads: 0 for a signed-in reader, whose
 *  storage is left unread, and 0 when the browser blocks storage, since
 *  the proxy still meters the guest's allowance. */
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

/** Whether /data treats the visitor as a guest: no session, or a session
 *  read that failed, so the page still renders when auth is down. */
export async function visitorIsGuest(readSession: () => Promise<unknown>): Promise<boolean> {
    try {
        return !(await readSession());
    } catch (error) {
        console.error('data: the session read failed, so the page renders for a guest', error);

        return true;
    }
}
