/**
 * The removals of harness cards the page owes the harness: each card the user took off the canvas
 * whose removal the harness has not confirmed. The set is saved with the conversation, and every
 * path that draws or saves a canvas leaves its cards off (`canvasWidgetsOf`), so the card stays off
 * whatever happened to the request.
 *
 * Two limits stay. Each tab keeps its set, and the last tab to save decides the saved one. And when
 * the answer to a `remove` the harness committed is lost, and the model then puts the card back at
 * the recorded revision, the resend takes it off again: the page cannot tell that case from a
 * `remove` that never landed.
 */

import type { CardRef } from '../chat/widgets.ts';
import type { CanvasBaseline } from './composition.ts';

export type OwedRemoval = { id: string; revision: number | null };

export type OwedSource = {
    owedRemovals?: OwedRemoval[];
    canvas?: CanvasBaseline | null;
    removedIds?: string[];
    localIds?: string[];
    widgets?: readonly { id: string; ref?: CardRef }[];
};

/**
 * A save from before `owedRemovals` owes the harness cards in `removedIds` that its baseline has,
 * where that baseline names a composition and has no `pinned`, since the page that saved it took
 * those off on the page alone. A fork's inherited cards (`localIds`) are left out.
 */
export const owedRemovalsOf = ({
    owedRemovals,
    canvas,
    removedIds = [],
    localIds = [],
    widgets = [],
}: OwedSource): OwedRemoval[] => {
    if (owedRemovals) {
        return owedRemovals;
    }

    if (canvas?.compositionId == null || canvas.pinned) {
        return [];
    }

    const removed = new Set(removedIds);
    const local = new Set(localIds);

    return canvas.ids
        .filter((id) => removed.has(id) && !local.has(id))
        .map((id) => ({
            id,
            revision: widgets.find((widget) => widget.id === id)?.ref?.revision ?? null,
        }));
};

export const owedIds = (owed: readonly OwedRemoval[]): Set<string> =>
    new Set(owed.map((entry) => entry.id));

/** The drawn revision can lag the manifest's until the card's read lands. */
export const knownRevision = (
    baseline: CanvasBaseline | null,
    drawn: ReadonlyMap<string, number>,
    id: string,
): number | null => {
    const known = [baseline?.revisions?.[id], drawn.get(id)].filter(
        (revision): revision is number => revision !== undefined,
    );

    return known.length === 0 ? null : Math.max(...known);
};

/** A card owed already keeps its entry. */
export const owe = (owed: OwedRemoval[], id: string, revision: number | null): OwedRemoval[] =>
    owed.some((entry) => entry.id === id) ? owed : [...owed, { id, revision }];

export const forgive = (owed: OwedRemoval[], id: string): OwedRemoval[] =>
    owed.some((entry) => entry.id === id) ? owed.filter((entry) => entry.id !== id) : owed;

export const confirm = (owed: OwedRemoval[], entry: OwedRemoval): OwedRemoval[] =>
    owed.includes(entry) ? owed.filter((other) => other !== entry) : owed;

/**
 * Settled are the cards the manifest lacks, and those the harness has at a newer revision than the
 * one removed, which the model drew again. An entry with an unknown removed revision settles only
 * when the card is gone.
 */
export const settle = (
    owed: OwedRemoval[],
    baseline: CanvasBaseline | null,
    drawn: ReadonlyMap<string, number>,
): OwedRemoval[] => {
    if (baseline?.compositionId == null) {
        return owed;
    }

    const held = new Set(baseline.ids);
    const kept = owed.filter((entry) => {
        const seen = knownRevision(baseline, drawn, entry.id);

        return (
            held.has(entry.id) &&
            !(entry.revision !== null && seen !== null && seen > entry.revision)
        );
    });

    return kept.length === owed.length ? owed : kept;
};

export const OWED_RESENDS = 5;

/** The composition and revision it is sent against, so a canvas changed since refuses it. */
export type OwedResend = {
    id: string;
    against: { compositionId: string; revision: number };
};

/**
 * Null while `held`: a reopened page has not taken the harness's state, and its saved baseline can
 * be older than the harness's canvas.
 */
export const nextResend = ({
    owed,
    baseline,
    inFlight,
    sent,
    held,
    skip = new Set(),
}: {
    owed: readonly OwedRemoval[];
    baseline: CanvasBaseline | null;
    inFlight: { has: (id: string) => boolean };
    sent: ReadonlyMap<string, number>;
    held: boolean;
    skip?: ReadonlySet<string>;
}): OwedResend | null => {
    if (held || baseline?.compositionId == null) {
        return null;
    }

    const onCanvas = new Set(baseline.ids);
    const entry = owed.find(
        ({ id }) =>
            onCanvas.has(id) &&
            !inFlight.has(id) &&
            !skip.has(id) &&
            (sent.get(id) ?? 0) < OWED_RESENDS,
    );

    return entry
        ? {
              id: entry.id,
              against: { compositionId: baseline.compositionId, revision: baseline.revision },
          }
        : null;
};

export type ResendOutcome = 'answered' | 'gone' | 'stale' | 'failed';

/**
 * What a resend goes against when the edit queue reaches it: the revision `baseline` has by then,
 * so the edits queued ahead of it do not make it stale. Once the entry is gone or the page has
 * another composition or none, it goes against the revision it was picked for. So does a card the
 * model drew again, which the harness then refuses as stale, so the card stays on the canvas.
 */
export const againstWhenSent = ({
    id,
    against,
    owed,
    baseline,
    drawn,
}: {
    id: string;
    against: OwedResend['against'];
    owed: readonly OwedRemoval[];
    baseline: CanvasBaseline | null;
    drawn: ReadonlyMap<string, number>;
}): OwedResend['against'] => {
    const entry = owed.find((other) => other.id === id);
    const known = knownRevision(baseline, drawn, id);
    const redrawn = entry?.revision != null && known !== null && known > entry.revision;

    return entry && !redrawn && baseline?.compositionId === against.compositionId
        ? { compositionId: against.compositionId, revision: baseline.revision }
        : against;
};

/** Each run in a row that leaves cards behind doubles the wait. */
export const OWED_RETRY_MS = 2_000;
export const OWED_RETRY_MAX_MS = 60_000;

export const owedRetryAfter = (runs: number): number | null =>
    runs === 0 ? null : Math.min(OWED_RETRY_MS * 2 ** (runs - 1), OWED_RETRY_MAX_MS);

/**
 * Sends the owed removals one at a time, each after the last answer, until `next` names none. A
 * `stale` answer reads the canvas again (`reread`, true when it took a newer canvas). A card that
 * fails, or whose re-read brought nothing newer, is left for a later run. `onCapped` hears a card
 * that reaches OWED_RESENDS without the harness taking it off. Resolves with the cards left behind.
 */
export const drainOwedRemovals = async ({
    next,
    send,
    reread,
    sent,
    onCapped,
}: {
    next: (skip: ReadonlySet<string>) => OwedResend | null;
    send: (resend: OwedResend) => Promise<ResendOutcome>;
    reread: () => Promise<boolean>;
    sent: Map<string, number>;
    onCapped: (id: string, outcome: ResendOutcome) => void;
}): Promise<string[]> => {
    const skip = new Set<string>();

    for (let resend = next(skip); resend; resend = next(skip)) {
        const count = (sent.get(resend.id) ?? 0) + 1;

        sent.set(resend.id, count);

        const outcome = await send(resend);

        if (outcome === 'failed' || (outcome === 'stale' && !(await reread()))) {
            skip.add(resend.id);
        }

        if ((outcome === 'stale' || outcome === 'failed') && count === OWED_RESENDS) {
            onCapped(resend.id, outcome);
        }
    }

    return [...skip].filter((id) => (sent.get(id) ?? 0) < OWED_RESENDS);
};
