import { owedIds, owedRemovalsOf } from '../studio/owedRemovals.ts';
import type { SavedConversation } from './history.ts';
import type { CardRef, TextWidget } from './widgets.ts';

export type CanvasCard = { id: string; turn: number; ref?: CardRef };

export type CanvasState<Card extends CanvasCard = SavedConversation['widgets'][number]> = {
    widgets: Card[];
} & Pick<
    SavedConversation,
    | 'pinnedIds'
    | 'removedIds'
    | 'graceIds'
    | 'graceTurn'
    | 'textCards'
    | 'canvas'
    | 'localIds'
    | 'owedRemovals'
>;

/**
 * For a save from before the page kept the harness manifest. A grace set stamped with an older turn
 * is stale.
 */
export const legacyCanvasWidgetsOf = <Card extends CanvasCard>({
    widgets,
    pinnedIds,
    graceIds = [],
    graceTurn = 0,
}: Pick<CanvasState<Card>, 'widgets' | 'pinnedIds' | 'graceIds' | 'graceTurn'>): Card[] => {
    const latestTurn = widgets.reduce((max, widget) => Math.max(max, widget.turn), 0);
    const grace = graceTurn === latestTurn ? graceIds : [];

    return widgets.filter(
        (widget) =>
            widget.turn === latestTurn ||
            pinnedIds.includes(widget.id) ||
            grace.includes(widget.id),
    );
};

/**
 * The harness's manifest (`canvas`) decides for the cards the harness has, and `removedIds` for the
 * ones it never had: a fork's inherited cards (`localIds`) and the text cards. A save with neither
 * `canvas` nor `localIds` keeps the rule it was drawn under, so an old conversation does not show
 * every card it ever drew. A card owed removal stays off until the harness confirms the removal.
 */
export const canvasWidgetsOf = <Card extends CanvasCard>(
    state: CanvasState<Card>,
): (Card | TextWidget)[] => {
    const { widgets, removedIds, textCards = [], canvas, localIds = [] } = state;
    const removed = new Set(removedIds);
    const shown = (widget: { id: string }) => !removed.has(widget.id);
    const local = new Set(localIds);
    const held = new Set(canvas?.ids ?? []);
    const owed = owedIds(owedRemovalsOf(state));
    const cards =
        canvas || local.size > 0
            ? widgets.filter((widget) =>
                  local.has(widget.id)
                      ? shown(widget)
                      : held.has(widget.id) && !owed.has(widget.id),
              )
            : legacyCanvasWidgetsOf(state).filter(
                  (widget) => shown(widget) && !owed.has(widget.id),
              );

    return [...cards, ...textCards.filter(shown)];
};

/**
 * The page that saved a baseline without pins showed cards by the turn rule, while a baseline shows
 * only the cards it lists, so the others become local. Every read of a stored conversation must go
 * through this, so each shows the cards the page that saved it showed.
 */
export const withUnheldShownCards = <State extends CanvasState<CanvasCard>>(
    saved: State,
): State => {
    const { canvas } = saved;

    if (!canvas || canvas.compositionId === null || canvas.pinned) {
        return saved;
    }

    const held = new Set([...canvas.ids, ...(saved.localIds ?? []), ...saved.removedIds]);
    const unheld = legacyCanvasWidgetsOf(saved)
        .map((widget) => widget.id)
        .filter((id) => !held.has(id));

    return unheld.length === 0
        ? saved
        : { ...saved, localIds: [...(saved.localIds ?? []), ...unheld] };
};

export const savedCanvasWidgetsOf = <Card extends CanvasCard>(
    saved: CanvasState<Card>,
): (Card | TextWidget)[] => canvasWidgetsOf(withUnheldShownCards(saved));

/** The first card for a card share, and every card for any other. */
export const shownCardsOf = <Card extends CanvasCard>({
    kind,
    saved,
}: {
    kind: string;
    saved: CanvasState<Card>;
}): (Card | TextWidget)[] => {
    const shown = savedCanvasWidgetsOf(saved);

    return kind === 'card' ? shown.slice(0, 1) : shown;
};

/** A text card and a fork's inherited card live only on the page. */
export const isHarnessCard = (
    {
        widgets,
        localIds = [],
    }: { widgets: readonly { id: string }[]; localIds?: readonly string[] },
    id: string,
): boolean => widgets.some((widget) => widget.id === id) && !localIds.includes(id);

/**
 * Every inherited card is local, and the ones its canvas did not show are removed, so Add brings
 * one back on the page alone.
 */
export const forkedCanvas = (
    saved: CanvasState,
): Pick<CanvasState, 'canvas' | 'localIds' | 'removedIds' | 'owedRemovals'> => {
    const shown = new Set(canvasWidgetsOf(saved).map((widget) => widget.id));
    const hidden = saved.widgets
        .filter((widget) => !shown.has(widget.id))
        .map((widget) => widget.id);

    return {
        canvas: null,
        localIds: saved.widgets.map((widget) => widget.id),
        removedIds: [...new Set([...saved.removedIds.filter((id) => !shown.has(id)), ...hidden])],
        owedRemovals: [],
    };
};
