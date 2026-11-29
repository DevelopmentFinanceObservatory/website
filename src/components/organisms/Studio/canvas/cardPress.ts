/**
 * What a press on the whiteboard does, decided in one place for both the
 * card's drag handler and the board's pan handler.
 *
 * With a mouse or pen, a press anywhere on a card outside its controls and
 * its selectable text drags it once the pointer has moved DRAG_THRESHOLD px.
 * A press that does not move stays a click on whatever it landed on. A
 * finger drags a card by its head row (`[data-drag-handle]` on CardHead and
 * on a LivePlaceholder's title) and its frame (the card's own box: its
 * padding and the gaps between its rows), after TOUCH_DRAG_THRESHOLD px. A
 * finger on the content pans the board, as does any press on a read-only
 * card. A wrapper inside the article that only lays rows out, such as
 * TextCard's measured `textInner`, carries `data-card-frame`. A press on the
 * wrapper itself is frame, and a press on a row inside it is that row's.
 * Controls and scrollbars keep the press to themselves.
 *
 * A table's body and a note's text carry `data-selectable`. A mouse or pen
 * press there selects text, and a finger pans the board.
 */
/**
 * Everything inside a card that owns its own press. `data-no-drag` is the
 * opt-out for anything the selector cannot name.
 */
const CONTROLS = 'button, a, input, textarea, select, [role="menuitem"], [data-no-drag]';

// The card's transform box in Whiteboard.tsx; `data-draggable` marks one the
// reader may move (absent on a read-only canvas and on a fading card).
const BOX = '[data-card-box]';

// A drag lifts the card only after the pointer travels this far (px), so a
// press that does not move stays a click. A finger wobbles more.
export const DRAG_THRESHOLD = 4;
export const TOUCH_DRAG_THRESHOLD = 6;

export type PressZone = 'control' | 'handle' | 'text' | 'content';

export type PressAction = 'drag' | 'pan' | 'none';

export type Press = {
    // PointerEvent.pointerType: 'mouse', 'pen' or 'touch'.
    pointerType: string;
    zone: PressZone;
    readOnly: boolean;
};

export const pressAction = ({ pointerType, zone, readOnly }: Press): PressAction => {
    if (zone === 'control') {
        return 'none';
    }

    if (readOnly) {
        return 'pan';
    }

    // A finger has no other way to move the board, so content pans it.
    if (pointerType === 'touch') {
        return zone === 'handle' ? 'drag' : 'pan';
    }

    return zone === 'text' ? 'none' : 'drag';
};

// A pending drag lifts the card once the pointer has moved far enough.
export const dragLifts = (dx: number, dy: number, pointerType: string): boolean =>
    Math.hypot(dx, dy) >= (pointerType === 'touch' ? TOUCH_DRAG_THRESHOLD : DRAG_THRESHOLD);

type PressTarget = Pick<
    Element,
    | 'closest'
    | 'hasAttribute'
    | 'tagName'
    | 'clientWidth'
    | 'clientHeight'
    | 'scrollWidth'
    | 'scrollHeight'
>;

// Where the press landed, from the target's padding edge
// (MouseEvent.offsetX and offsetY).
export type PressPoint = { offsetX: number; offsetY: number };

// A press on a scroll container's scrollbar lands past its client box. The
// vertical bar sits right of `clientWidth` and the horizontal one below
// `clientHeight`.
const onScrollbar = (target: PressTarget, point: PressPoint | undefined): boolean =>
    !!point &&
    ((target.scrollHeight > target.clientHeight && point.offsetX >= target.clientWidth) ||
        (target.scrollWidth > target.clientWidth && point.offsetY >= target.clientHeight));

export const pressZone = (target: PressTarget, box: unknown, point?: PressPoint): PressZone => {
    if (target.closest(CONTROLS) || onScrollbar(target, point)) {
        return 'control';
    }

    // The box itself answers for a filtered-out card, whose article ignores
    // the pointer.
    if (
        target === box ||
        target.tagName === 'ARTICLE' ||
        target.hasAttribute('data-card-frame') ||
        target.closest('[data-drag-handle]')
    ) {
        return 'handle';
    }

    return target.closest('[data-selectable]') ? 'text' : 'content';
};

/**
 * The action for a pointer press on the board, or null when it did not land
 * on a card.
 */
export const cardPressAction = (event: {
    target: EventTarget | null;
    pointerType: string;
    nativeEvent?: PressPoint;
}): PressAction | null => {
    const target = event.target as Element | null;
    const box = target?.closest?.(BOX);

    if (!target || !box) {
        return null;
    }

    return pressAction({
        pointerType: event.pointerType,
        zone: pressZone(target, box, event.nativeEvent),
        readOnly: !box.hasAttribute('data-draggable'),
    });
};
