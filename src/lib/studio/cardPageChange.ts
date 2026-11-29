/**
 * The card page's rules for a change it sent: which turn is that change's
 * edit turn (`sentTurn`), whether the change arrived (`sentArrived`), and
 * whether the page may move focus to a `Change` once the card redraws
 * (`mayTakeFocus`).
 */

import type { ChangeMessage, ChangeRowKey } from './cardChange.ts';

/** A change the card page sent: the card it was asked of, the row and the
 *  role, and the latest turn the transcript held when it went (`since`,
 *  latestTurn), so an earlier change to the same row is never taken for it. */
export type SentChange = { card: string; key: ChangeRowKey; role?: string; since: number };

/** A transcript message with the turn a live prompt carries. */
export type TurnMessage = ChangeMessage & { turn?: number };

/** The latest turn among `messages`' prompts, or 0 when none carries one. */
export const latestTurn = (messages: readonly TurnMessage[]): number =>
    messages.reduce((latest, message) => Math.max(latest, message.turn ?? 0), 0);

/**
 * The turn of `sent`'s edit: the first prompt after `sent.since` marked as a
 * change to `sent`'s row and role of a card of `chain` (the standing card and
 * those it replaced, replacedChain). A queued change goes to the card
 * standing when its turn comes, so its mark can name a later card of the
 * chain than `sent.card`. Undefined while the change waits in the queue.
 */
export const sentTurn = (
    sent: SentChange,
    chain: readonly string[],
    messages: readonly TurnMessage[],
): number | undefined =>
    messages.find(
        (message) =>
            message.role === 'user' &&
            message.turn !== undefined &&
            message.turn > sent.since &&
            message.edit !== undefined &&
            chain.includes(message.edit.card) &&
            message.edit.row === sent.key &&
            message.edit.role === sent.role,
    )?.turn;

/**
 * Whether `sent` arrived: its edit turn drew the card standing now, whose
 * `changedIn` (placeCard) records that turn. A replacement drawn by another
 * turn, such as a change of another row the page sent first, leaves `sent`
 * waiting, so its refusal stays reportable (sentRefusal).
 */
export const sentArrived = (
    sent: SentChange,
    chain: readonly string[],
    messages: readonly TurnMessage[],
    changedIn: readonly number[] = [],
): boolean => {
    if (!chain.includes(sent.card)) return false;

    const turn = sentTurn(sent, chain, messages);

    return turn !== undefined && changedIn.includes(turn);
};

/** Whether a redraw of the card may move focus to a `Change`: nothing holds
 *  focus (`active` is null or the page `body`), or the card page holds it,
 *  as when a control the redraw takes away had it. A reader typing elsewhere,
 *  as in the prompt, keeps their place. */
export const mayTakeFocus = <TNode>(
    active: TNode | null,
    body: TNode | null,
    page: { contains: (node: TNode) => boolean } | null,
): boolean => active === null || active === body || (page?.contains(active) ?? false);
