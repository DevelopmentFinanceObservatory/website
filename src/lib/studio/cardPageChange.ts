import type { ChangeMessage, ChangeRowKey } from './cardChange.ts';

/** A change the card page sent. `since` is the latest turn in the transcript when it went, so an
 *  earlier change to the same row is never taken for it. */
export type SentChange = { card: string; key: ChangeRowKey; role?: string; since: number };

export type TurnMessage = ChangeMessage & { turn?: number };

export const latestTurn = (messages: readonly TurnMessage[]): number =>
    messages.reduce((latest, message) => Math.max(latest, message.turn ?? 0), 0);

/** The turn of `sent`'s edit. A queued change goes to the card standing when its turn comes, so its
 *  mark can name a later card of `chain` than `sent.card`. Undefined while the change waits in the
 *  queue. */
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

/** Whether `sent`'s edit turn drew the standing card. A replacement drawn by another turn, such as
 *  a change of another row, leaves `sent` waiting, so its refusal stays reportable. */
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

/** True when nothing has focus (`active` is null or `body`), or the card page has it, as when the
 *  redraw takes away a control that had it. A reader typing elsewhere keeps their place. */
export const mayTakeFocus = <TNode>(
    active: TNode | null,
    body: TNode | null,
    page: { contains: (node: TNode) => boolean } | null,
): boolean => active === null || active === body || (page?.contains(active) ?? false);
