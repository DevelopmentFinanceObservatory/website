import { asRecord } from '../asRecord.ts';
import type { CanvasBaseline } from '../studio/composition.ts';
import type { OwedRemoval } from '../studio/owedRemovals.ts';
import type { CanvasCard, CanvasState } from './canvas.ts';
import type { TextWidget } from './widgets.ts';

/**
 * The canvas fields of a stored share's payload, which arrives as unchecked
 * JSON.
 *
 * No database, React, or path-alias dependency, so `node --test` imports it.
 */

/** A card of a stored payload, with the id and kind every reader needs. */
export type PayloadWidget = Record<string, unknown> & { id: string; kind: string };

/** The well-formed cards of a stored share's payload. */
export const widgetsOf = (payload: unknown): PayloadWidget[] => {
    const widgets = asRecord(payload)?.['widgets'];

    return Array.isArray(widgets)
        ? widgets.filter(
              (widget): widget is PayloadWidget =>
                  asRecord(widget) !== undefined &&
                  typeof widget['id'] === 'string' &&
                  typeof widget['kind'] === 'string',
          )
        : [];
};

const stringsOf = (value: unknown): string[] | undefined =>
    Array.isArray(value) && value.every((item) => typeof item === 'string') ? value : undefined;

const isNumberRecord = (value: unknown): value is Record<string, number> => {
    const record = asRecord(value);

    return record !== undefined && Object.values(record).every((item) => typeof item === 'number');
};

// A payload's composition baseline, or undefined for one that is missing or
// malformed, which the canvas reads as no baseline.
const baselineOf = (value: unknown): CanvasBaseline | undefined => {
    const canvas = asRecord(value);
    const ids = stringsOf(canvas?.['ids']);
    const compositionId = canvas?.['compositionId'];
    const revision = canvas?.['revision'];
    const pinned = canvas?.['pinned'];
    const revisions = canvas?.['revisions'];

    if (
        !ids ||
        !(compositionId === null || typeof compositionId === 'string') ||
        typeof revision !== 'number' ||
        (pinned !== undefined && !stringsOf(pinned)) ||
        (revisions !== undefined && !isNumberRecord(revisions))
    ) {
        return undefined;
    }

    return {
        compositionId,
        revision,
        ids,
        ...(pinned === undefined ? {} : { pinned: pinned as string[] }),
        ...(revisions === undefined ? {} : { revisions: revisions as Record<string, number> }),
    };
};

const owedOf = (value: unknown): OwedRemoval[] | undefined =>
    Array.isArray(value) &&
    value.every((entry) => {
        const owed = asRecord(entry);

        return (
            typeof owed?.['id'] === 'string' &&
            (owed['revision'] === null || typeof owed['revision'] === 'number')
        );
    })
        ? (value as OwedRemoval[])
        : undefined;

const textCardsOf = (value: unknown): TextWidget[] | undefined =>
    Array.isArray(value)
        ? value.filter((card): card is TextWidget => {
              const text = asRecord(card);

              return text?.['kind'] === 'text' && typeof text['id'] === 'string';
          })
        : undefined;

/** The fields of a share's payload that decide which cards its canvas shows
 *  (canvasWidgetsOf), with `widgets` in place of its own. A field that is
 *  missing or malformed reads as a save without it: no pins, removals,
 *  baseline, local or owed cards, grace, or text cards. */
export const canvasStateOf = <Card extends CanvasCard>(
    payload: unknown,
    widgets: Card[],
): CanvasState<Card> => {
    const saved = asRecord(payload);
    const graceTurn = saved?.['graceTurn'];

    return {
        widgets,
        pinnedIds: stringsOf(saved?.['pinnedIds']) ?? [],
        removedIds: stringsOf(saved?.['removedIds']) ?? [],
        graceIds: stringsOf(saved?.['graceIds']),
        graceTurn: typeof graceTurn === 'number' ? graceTurn : undefined,
        textCards: textCardsOf(saved?.['textCards']),
        canvas: baselineOf(saved?.['canvas']),
        localIds: stringsOf(saved?.['localIds']),
        owedRemovals: owedOf(saved?.['owedRemovals']),
    };
};
