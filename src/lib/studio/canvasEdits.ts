import type { CanvasBaseline } from './composition.ts';
import { abortableSleep, CompositionRefusal, isNoBlock } from './studioClient.ts';
import type { CompositionManifest, MutationOperation } from './wire.ts';

/** The most sends of a canvas edit while the answer is 503 `transient_unavailable`. */
export const CANVAS_EDIT_ATTEMPTS = 3;

/** The most sends while the answer is a busy 409 and the page has no turn running. Each counts
 *  against the proxy's per-address rate limit. */
export const CANVAS_EDIT_BUSY_ATTEMPTS = 5;

/** How long an edit is sent again while the page's own turn keeps the harness busy, which lasts the
 *  whole turn. Counted from the edit's first send. */
export const CANVAS_EDIT_TURN_WAIT_MS = 180_000;

/** The seconds to wait before sending an edit again after `failure`, the `attempt`-th answer with
 *  its status. A 409 `transient_unavailable` is sent again for as long as `ownTurn`, then up to
 *  `CANVAS_EDIT_BUSY_ATTEMPTS` sends, and a 503 up to `CANVAS_EDIT_ATTEMPTS`. At least a second,
 *  and at least the wait the refusal names. Null is final. */
export const canvasEditRetryAfter = (
    failure: unknown,
    attempt: number,
    ownTurn = false,
): number | null => {
    if (!(failure instanceof CompositionRefusal)) {
        return null;
    }

    const { status, error, proxy } = failure;
    const transient =
        error?.error === 'transient_unavailable' || proxy?.code === 'transient_unavailable';
    const retried =
        transient &&
        ((status === 409 && (ownTurn || attempt < CANVAS_EDIT_BUSY_ATTEMPTS)) ||
            (status === 503 && attempt < CANVAS_EDIT_ATTEMPTS));

    return retried
        ? Math.max(1, error?.retry_after_seconds ?? proxy?.retryAfterSeconds ?? 1)
        : null;
};

/** The removes of a "no block" refusal, whose cards the harness has taken off already or never had.
 *  Empty for any other failure, which only rolls the edit back. */
export const refusedRemoves = (
    operations: readonly MutationOperation[],
    failure: unknown,
): string[] =>
    failure instanceof CompositionRefusal && isNoBlock(failure)
        ? operations.flatMap((operation) =>
              operation.op === 'remove' ? [operation.component_id] : [],
          )
        : [];

/** The harness refuses an edit once the canvas has moved on from this composition and revision. A
 *  function is read each time the edit goes. */
export type EditAgainst =
    | { compositionId: string; revision: number }
    | (() => { compositionId: string; revision: number });

/**
 * Serialises each session's canvas edits, so a Remove then an Add land in order. An edit waiting to
 * be sent again blocks the edits behind it.
 * Busy and unavailable answers count apart, so a long busy spell leaves the 503 sends intact. A
 * busy answer during the page's own turn, within `CANVAS_EDIT_TURN_WAIT_MS`, counts toward no
 * limit, so an edit made during a long turn lands once the turn ends.
 * `reset` drops the answers of edits sent before it and stops an edit waiting to be sent again.
 * `enqueue` resolves true when the harness answered the edit with a manifest.
 */
export const createCanvasEdits = ({
    mutate,
    onManifest,
    onFailure,
    sleep = abortableSleep,
    ownTurn = () => false,
    now = Date.now,
}: {
    mutate: (
        session: string,
        operations: MutationOperation[],
        against?: { compositionId: string; revision: number },
    ) => Promise<CompositionManifest | null>;
    onManifest: (manifest: CompositionManifest) => void;
    onFailure: (operations: MutationOperation[], error: unknown) => void;
    sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
    ownTurn?: () => boolean;
    now?: () => number;
}) => {
    let generation = 0;
    let leaving = new AbortController();
    const chains = new Map<string, Promise<unknown>>();

    return {
        reset: () => {
            generation += 1;
            leaving.abort();
            leaving = new AbortController();
        },
        enqueue: (
            session: string,
            operations: MutationOperation[],
            against?: EditAgainst,
        ): Promise<boolean> => {
            const queuedGeneration = generation;
            const { signal } = leaving;
            const chain = (chains.get(session) ?? Promise.resolve()).then(async () => {
                const answered = new Map<number, number>();
                const started = now();

                for (;;) {
                    let failure: unknown;

                    try {
                        const manifest = await mutate(
                            session,
                            operations,
                            typeof against === 'function' ? against() : against,
                        );

                        if (manifest) {
                            if (queuedGeneration === generation) {
                                onManifest(manifest);
                            }

                            return true;
                        }
                    } catch (error) {
                        failure = error;
                    }

                    const status = failure instanceof CompositionRefusal ? failure.status : 0;
                    const turnBusy =
                        status === 409 && ownTurn() && now() - started < CANVAS_EDIT_TURN_WAIT_MS;
                    const attempt = (answered.get(status) ?? 0) + (turnBusy ? 0 : 1);

                    answered.set(status, attempt);

                    const wait = canvasEditRetryAfter(failure, attempt, turnBusy);

                    if (wait !== null && queuedGeneration === generation) {
                        const woke = await sleep(wait * 1000, signal).then(
                            () => true,
                            () => false,
                        );

                        if (woke && queuedGeneration === generation) {
                            continue;
                        }

                        return false;
                    }

                    if (queuedGeneration === generation) {
                        onFailure(operations, failure);
                    }

                    return false;
                }
            });

            chains.set(session, chain);

            return chain.finally(() => {
                if (chains.get(session) === chain) {
                    chains.delete(session);
                }
            });
        },
    };
};

export const pinEdit = (pinnedIds: readonly string[], id: string): MutationOperation => ({
    op: pinnedIds.includes(id) ? 'unpin' : 'pin',
    component_id: id,
});

// Edits the harness has not answered yet, by card: what the latest one asks for (`on`), and how
// many are in flight.
type PendingToggles = ReadonlyMap<string, { on: boolean; count: number }>;

export type PendingPins = PendingToggles;

export type PendingCards = PendingToggles;

type CardOperation = Extract<MutationOperation, { component_id: string }>;
type ToggleOp = CardOperation['op'];

const togglesOf = (
    operations: readonly MutationOperation[],
    on: ToggleOp,
    off: ToggleOp,
): CardOperation[] =>
    operations.filter(
        (operation): operation is CardOperation => operation.op === on || operation.op === off,
    );

const withTogglesSent = (
    pending: PendingToggles,
    operations: readonly MutationOperation[],
    on: ToggleOp,
    off: ToggleOp,
): PendingToggles => {
    const next = new Map(pending);

    for (const operation of togglesOf(operations, on, off)) {
        next.set(operation.component_id, {
            on: operation.op === on,
            count: (next.get(operation.component_id)?.count ?? 0) + 1,
        });
    }

    return next;
};

const withTogglesSettled = (
    pending: PendingToggles,
    operations: readonly MutationOperation[],
    on: ToggleOp,
    off: ToggleOp,
): PendingToggles => {
    const next = new Map(pending);

    for (const operation of togglesOf(operations, on, off)) {
        const sent = next.get(operation.component_id);

        if (sent && sent.count > 1) {
            next.set(operation.component_id, { ...sent, count: sent.count - 1 });
        } else if (sent) {
            next.delete(operation.component_id);
        }
    }

    return next;
};

export const withPinsSent = (
    pending: PendingPins,
    operations: readonly MutationOperation[],
): PendingPins => withTogglesSent(pending, operations, 'pin', 'unpin');

/** For a manifest or a refusal. A card with no edit left in flight shows the manifest's pin. */
export const withPinsSettled = (
    pending: PendingPins,
    operations: readonly MutationOperation[],
): PendingPins => withTogglesSettled(pending, operations, 'pin', 'unpin');

export const withCardsSent = (
    pending: PendingCards,
    operations: readonly MutationOperation[],
): PendingCards => withTogglesSent(pending, operations, 'add', 'remove');

/** For a manifest or a refusal. A card with no edit left in flight shows where the manifest has it,
 *  so a refused edit is rolled back. */
export const withCardsSettled = (
    pending: PendingCards,
    operations: readonly MutationOperation[],
): PendingCards => withTogglesSettled(pending, operations, 'add', 'remove');

/** `canvas` with each card that has an add or remove in flight where that edit asks, so the user's
 *  edit shows at once. With no manifest baseline (`canvas` null), the edits are overlaid on the
 *  cards the page shows (`pageIds`), as a legacy canvas. Null for no canvas, and for no baseline
 *  with nothing in flight or no `pageIds`. */
export const shownCanvas = (
    canvas: CanvasBaseline | null,
    pending: PendingCards,
    pageIds?: readonly string[],
): CanvasBaseline | null => {
    if (pending.size === 0) {
        return canvas;
    }

    const base = canvas ?? (pageIds && { compositionId: null, revision: -1, ids: [...pageIds] });

    if (!base) {
        return null;
    }

    const kept = base.ids.filter((id) => pending.get(id)?.on !== false);
    const added = [...pending]
        .filter(([id, sent]) => sent.on && !kept.includes(id))
        .map(([id]) => id);

    return { ...base, ids: [...kept, ...added] };
};

/** `visible` draws the cards a canvas shows. With no manifest baseline the cards are drawn afresh
 *  at each call, so a card a running turn draws after an edit went out shows, and only the cards
 *  the edits name change. */
export const editedCanvasCards = <Card extends { id: string }>(
    canvas: CanvasBaseline | null,
    pending: PendingCards,
    visible: (canvas: CanvasBaseline | null) => Card[],
): Card[] =>
    canvas || pending.size === 0
        ? visible(shownCanvas(canvas, pending))
        : visible(
              shownCanvas(
                  null,
                  pending,
                  visible(null).map(({ id }) => id),
              ),
          );

/** The manifest's pins, with each card that has an edit in flight as that edit asks. Null for a
 *  legacy canvas, or a baseline saved without pins, whose pins stay the save's. */
export const shownPins = (canvas: CanvasBaseline | null, pending: PendingPins): string[] | null => {
    if (!canvas?.pinned) {
        return null;
    }

    const kept = canvas.pinned.filter((id) => pending.get(id)?.on !== false);
    const asked = [...pending]
        .filter(([id, sent]) => sent.on && !kept.includes(id))
        .map(([id]) => id);

    return [...kept, ...asked];
};

/** Takes the harness cards' pins from `harnessPins` and keeps those of cards the harness never had.
 *  The same array when they already agree. */
export const withHarnessPins = (
    pinnedIds: string[],
    harnessPins: readonly string[],
    isHarness: (id: string) => boolean,
): string[] => {
    const next = [
        ...pinnedIds.filter((id) => !isHarness(id) && !harnessPins.includes(id)),
        ...harnessPins,
    ];

    return next.length === pinnedIds.length && next.every((id, at) => id === pinnedIds[at])
        ? pinnedIds
        : next;
};
