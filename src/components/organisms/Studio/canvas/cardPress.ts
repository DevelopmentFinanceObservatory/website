/**
 * What a press on the whiteboard does, decided in one place for the card's drag handler and the
 * board's pan handler. With a mouse or pen, a press outside the card's controls and its
 * `data-selectable` text drags it. A finger drags a card by its head row (`data-drag-handle`) and
 * its frame (padding and gaps), and pans the board from its content.
 * A wrapper inside the article that only lays rows out, such as TextCard's `textInner`, has
 * `data-card-frame`, and a press on the wrapper itself counts as frame. With `column` a finger only
 * scrolls.
 */
/** Everything inside a card that handles its presses itself. `data-no-drag` is the opt-out for
 *  anything the selector cannot name. */
const CONTROLS = 'button, a, input, textarea, select, [role="menuitem"], [data-no-drag]';

const BOX = '[data-card-box]';

// A press that moves less than this (px) stays a click. A finger wobbles more.
export const DRAG_THRESHOLD = 4;
export const TOUCH_DRAG_THRESHOLD = 6;

export type PressZone = 'control' | 'handle' | 'text' | 'content';

export type PressAction = 'drag' | 'pan' | 'none';

export type Press = {
    pointerType: string;
    zone: PressZone;
    readOnly: boolean;
    column?: boolean;
};

export const pressAction = ({
    pointerType,
    zone,
    readOnly,
    column = false,
}: Press): PressAction => {
    if (zone === 'control') {
        return 'none';
    }

    if (readOnly) {
        return 'pan';
    }

    // A finger has no other way to move the board, so content pans it.
    if (pointerType === 'touch') {
        return zone === 'handle' && !column ? 'drag' : 'pan';
    }

    return zone === 'text' ? 'none' : 'drag';
};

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

// Where the press landed, from the target's padding edge (`MouseEvent.offsetX` and `offsetY`).
export type PressPoint = { offsetX: number; offsetY: number };

// A press on a scroll container's scrollbar lands past its client box.
const onScrollbar = (target: PressTarget, point: PressPoint | undefined): boolean =>
    !!point &&
    ((target.scrollHeight > target.clientHeight && point.offsetX >= target.clientWidth) ||
        (target.scrollWidth > target.clientWidth && point.offsetY >= target.clientHeight));

export const pressZone = (target: PressTarget, box: unknown, point?: PressPoint): PressZone => {
    if (target.closest(CONTROLS) || onScrollbar(target, point)) {
        return 'control';
    }

    // A filtered-out card's article ignores the pointer, so the box itself answers for it.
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

export const cardPressAction = (
    event: {
        target: EventTarget | null;
        pointerType: string;
        nativeEvent?: PressPoint;
    },
    column = false,
): PressAction | null => {
    const target = event.target as Element | null;
    const box = target?.closest?.(BOX);

    if (!target || !box) {
        return null;
    }

    return pressAction({
        pointerType: event.pointerType,
        zone: pressZone(target, box, event.nativeEvent),
        readOnly: !box.hasAttribute('data-draggable'),
        column,
    });
};

export type SelectTarget = { card: string; zone: PressZone } | 'grid' | 'control';

/** The selection after a press that ended in a click, or undefined when the press changes nothing.
 *  A press that moved or that closed a card menu selects nothing, and a press on a card's controls
 *  is theirs. */
export const selectionAfter = ({
    target,
    moved,
    closedMenu,
    selected,
}: {
    target: SelectTarget;
    moved: boolean;
    closedMenu: boolean;
    selected: string | null;
}): string | null | undefined => {
    if (moved || closedMenu || target === 'control') {
        return undefined;
    }

    if (target === 'grid') {
        return selected === null ? undefined : null;
    }

    if (target.zone === 'control') {
        return undefined;
    }

    return selected === target.card ? null : target.card;
};

export const selectTarget = (target: Element, point?: PressPoint): SelectTarget => {
    const box = target.closest(BOX);
    const card = box?.closest('[data-card-id]')?.getAttribute('data-card-id');

    if (box && card) {
        return { card, zone: pressZone(target, box, point) };
    }

    return target.closest(`${CONTROLS}, [data-beacon]`) ? 'control' : 'grid';
};

/** The cards whose menu still counts as open. A menu that unmounts with its card (taken off, or
 *  redrawn under a new id) reports no close, so its card's id is dropped here. Returns `open`
 *  itself when every id is live. */
export const liveMenus = (
    open: ReadonlySet<string>,
    isLive: (id: string) => boolean,
): ReadonlySet<string> => {
    const kept = [...open].filter(isLive);

    return kept.length === open.size ? open : new Set(kept);
};
