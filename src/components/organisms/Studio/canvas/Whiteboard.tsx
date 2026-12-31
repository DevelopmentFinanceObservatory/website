'use client';

import classNames from 'classnames';
import {
    type MutableRefObject,
    useEffect,
    useEffectEvent,
    useLayoutEffect,
    useMemo,
    useRef,
    useState,
} from 'react';
import { createPortal } from 'react-dom';

import BeaconLayer from './BeaconLayer';
import { computeBeacons } from './beacons';
import {
    arrivalBlock,
    type Block,
    BLOCK_INSET,
    blockOf,
    outlinedTurn,
    questionTurn,
    replyBlock,
    revealOffset,
} from './blocks';
import { restingTop, scrollerOf, scrollView } from './board';
import { DRAG_THRESHOLD, selectionAfter, type SelectTarget, selectTarget } from './cardPress';
import CardBody from './cards/CardBody';
import type { CardExtras } from './cards/types';
import ComingOutline from './ComingOutline';
import { type Coming, comingNotice, titledGhosts } from './comingGhosts';
import { createHeldReveal } from './heldReveal';
import {
    type CardView,
    effectiveKind,
    FILTER_KIND,
    GAP,
    isSparkline,
    type Rect,
    resolveCardView,
} from './layout';
import { createOutlineView, takesOutline } from './outlineView';
import UnavailableCard from './cards/UnavailableCard';
import ReadableImage, { type ReadableImageRequest } from './ReadableImage';
import { moveTo, shapedAt, step } from './rows';
import { useArrivals } from './useArrivals';
import { useBoardView } from './useBoardView';
import { useCardDrag } from './useCardDrag';
import { useCardResize } from './useCardResize';
import { useFilterFly } from './useFilterFly';
import { usePan } from './usePan';
import { usePointing } from './usePointing';
import { useShockwave } from './useShockwave';
import { type BoardChange, type GhostSlot, type SavedBoard, useSlots } from './useSlots';
import styles from './Whiteboard.module.scss';

import type { CardShapes } from '../hooks/useCanvasDocument';

import GridPattern, { GRID_CELL } from '@/components/atoms/GridPattern/GridPattern';
import { useGridCell } from '@/hooks/useGridCell';
import { useIsPhone } from '@/hooks/useMediaQuery';
import { usePrefersReducedMotion } from '@/hooks/usePrefersReducedMotion';
import type { CardLayout, ReaderMarks } from '@/lib/chat/history';
import type { Widget } from '@/lib/chat/widgets';
import { standingFor } from '@/lib/studio/cardIdentity';
import { cardRefOf } from '@/lib/studio/cardDownload';
import { cardImageName, cardNode, downloadCardImage } from '@/lib/studio/cardImage';
import { cardUnitOffer } from '@/lib/studio/cardUnit';
import { faceStaleLine } from '@/lib/studio/dataThrough';
import { cardLiveOf, type LiveCanvas } from '@/lib/studio/liveCards';
import { flyTarget } from '@/lib/studio/promptShell';
import { type ThemeDerived, themeVars } from '@/lib/studio/theme';
import { widgetTitle } from '@/lib/studio/widgetTitle';
import type { UnitChoice } from '@/lib/studio/wire';

// The board's own actions, for the workspace toolbar and the chat.
export type BoardActions = {
    tidy: () => BoardChange;
    undo: () => BoardChange;
    gather: (ids: string[]) => BoardChange;
    canGather: (ids: string[]) => boolean;
};

// The pause between emptying the placeholders' status and filling it, so a
// batch that reads like the last is heard again.
const NOTICE_GAP_MS = 60;

// The longest wait, in ms, for the rows to come to rest before the held card is
// brought into view.
const REVEAL_WAIT_MS = 1000;

const scrollBehavior = (): ScrollBehavior =>
    window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';

/**
 * What the Prompt layout adds to the canvas. Its presence makes the canvas
 * dock-aware: the grid starts at the sheet's own corner with the cards one
 * cell in (useBoardView's SheetFrame), a prompt floats over the canvas's
 * foot, so the sheet runs on below its last row by the prompt's height
 * (--dock-rest, --dock-current on an ancestor), and the bottom beacons and
 * the view's moves keep clear of it.
 */
export type PromptCanvas = {
    // Px the session panel is about to take at the right. The rows wrap to
    // the narrower width. 0 while the panel is open already.
    reserveRight: number;
    // The selected card, whose value the parent owns. With `onSelect` each
    // card is a toggle: a press on it that does not move, or Enter or Space
    // on its toggle, selects or clears it, and a press on the empty sheet
    // clears.
    selectedId: string | null;
    onSelect: (id: string | null) => void;
    // The card the session panel shows, outlined and brought into view.
    heldId: string | null;
    // Whether the session panel stands beside the canvas and takes its width.
    panelBeside: boolean;
    // Cards outlined faintly as the same plan's cards.
    litIds: readonly string[];
    // The card the pointer or keyboard focus rests on, after POINT_REST_MS.
    // Null at once when it leaves. Silent while a card menu is open.
    onPoint: (id: string | null) => void;
    // Cards a research plan made, whose menu opens with View Research Plan.
    viewPlanIds: ReadonlySet<string>;
    onViewPlan: (id: string) => void;
    // The page turn of the question being answered, or null while none is.
    // When a turn ends, the view brings the highest row its cards landed in
    // to one cell under the top, or moves the least that shows them when that
    // row holds another question's card. One turn can follow another with no idle
    // render between (a queued question), so turns are told apart by number.
    answering: number | null;
    // The cards the running turn has announced (comingGhosts.ts). Each
    // stands in the rows as a dashed outline until its card takes its place.
    coming: readonly Coming[];
    // The card each question was asked about, by turn. It is the card selected
    // when the question was sent. A turn with nothing on the board goes to
    // that card's row, and the view keeps that card in sight.
    anchors: Readonly<Record<number, string>>;
};

export type WhiteboardProps = {
    widgets: Widget[];
    filter?: string;
    pinnedIds: string[];
    onTogglePin: (id: string) => void;
    onRemove: (id: string) => void;
    onAskFollowUp: (id: string, title: string) => void;
    // Card menu → Change unit → Send, on a card whose frame offers other
    // units. Absent on a sheet where no turn can run.
    onChangeUnit?: (id: string, unit: UnitChoice) => void;
    // Why card changes wait (changesHeld), which the Change unit row shows
    // in place of opening its panel. Null or absent when they can go.
    changesHeld?: string | null;
    // Opens one card's More Info panel.
    onCardInfo: (id: string) => void;
    // The card whose panel is open: it floats centred over the dimmed page.
    focusedId?: string | null;
    // Text cards edit through their modal (prefilled) — the parent owns it.
    onEditText: (id: string) => void;
    // Every other card renames through the Edit Title modal (parent-owned);
    // `titles` carries the renames.
    onEditTitle: (id: string) => void;
    titles: Record<string, string>;
    // User notes on data cards, by widget id (parent-owned, saved with the
    // conversation); the modal is the parent's too.
    notes: Record<string, string>;
    onEditNote: (id: string) => void;
    onRemoveNote: (id: string) => void;
    // A restored conversation's saved board. The cards it names take their
    // saved places, by the saved rows when it has them and by the rects
    // otherwise. Read once each time it changes.
    initialLayout?: CardLayout;
    initialOrder?: string[][][];
    initialPads?: Record<string, number>;
    initialMine?: ReaderMarks;
    // Reports the board after every change, for persistence.
    onLayoutChange?: (saved: SavedBoard) => void;
    // The turn each harness card came in, so a turn's cards land together.
    turns: Record<string, number>;
    // Cards that replaced another in its slot, new id → old id: each keeps
    // the old card's place and size.
    replacedIds?: Record<string, string>;
    // Filled with a fly-to-card function for the parent (Activity → View on
    // whiteboard, chat chips).
    flyToCardRef?: MutableRefObject<((id: string) => void) | null>;
    // Filled with Tidy, Undo and Gather for the parent.
    boardActionsRef?: MutableRefObject<BoardActions | null>;
    // Called with true when the board gains a snapshot Undo can restore,
    // and with false when it drops it.
    onUndoChange?: (available: boolean) => void;
    // The resolved canvas theme (Customize) — Chart.js and the shockwave
    // need hex values, the SCSS reads the matching --th-* variables.
    theme: ThemeDerived;
    // Per-card visualisation picked in the kebab (owned by the parent, so
    // the filters/tabs see the effective kind and it persists).
    views: Record<string, CardView>;
    onViewChange: (id: string, view: CardView) => void;
    // Per-card plot ratio set by dragging a chart card's height (owned by
    // the parent, so it persists and a share holds it).
    ratios: Record<string, number>;
    onRatioChange: (id: string, ratio: number) => void;
    // Per-card row pitch of a ranking, held the same way.
    pitches?: Record<string, number>;
    onPitchChange?: (id: string, pitch: number) => void;
    // Per-card body rows a table shows, held the same way.
    shownRows?: Record<string, number>;
    onShownRowsChange?: (id: string, rows: number) => void;
    // Undo after Tidy or Gather puts the shapes from before the press back.
    onShapesRestore?: (shapes: CardShapes) => void;
    // Card menu → Share (link / embed of that one card).
    onShare?: (id: string) => void;
    // Card download button → Download Data (that card's rows).
    onDownload?: (id: string) => void;
    // A shared or embedded sheet: cards can't be moved, resized, pinned or
    // acted on — panning, tooltips and legends still work.
    readOnly?: boolean;
    // A read-only sheet whose cards may still be resized (a share page):
    // the grip shows, and the sizes and ratios it sets are the viewer's
    // alone — a share has no conversation to save them to.
    resizable?: boolean;
    // A one-card share: the card sits in the middle of the view (re-centred
    // as the view resizes), and the sheet is a still with no shockwaves.
    centerSingle?: boolean;
    // A live share's canvas: each data card's refresh state, handed to the
    // card with the share's id and creation time. Absent for a snapshot and
    // in the owner's Studio.
    live?: LiveCanvas;
    // The Prompt layout's canvas. Absent in the classic layout.
    prompt?: PromptCanvas;
    // A read-only sheet laid out whole in a page that does the scrolling: it
    // neither pans nor draws a grid or waves, and its text can be selected.
    page?: boolean;
    // The cards with nothing to draw, which keep their boxes, each with its sentence.
    unavailable?: Readonly<Record<string, string>>;
    // What a card says of data that may not be the latest, where the live canvas's
    // own words (`faceStaleLine`) are not enough.
    staleLines?: Readonly<Record<string, string>>;
    // The cards that stand at the height of their content (useSlots).
    fromContent?: readonly string[];
};

/**
 * The whiteboard sheet: cards laid out in rows on exact pattern cells
 * (useSlots), its own grid layer scrolling along, drag-to-rearrange by a
 * card's head row and frame, corner resize, background panning, off-screen
 * beacons and the arrival shockwave. The sheet is as wide as the view and as
 * tall as its rows, and scrolls down only.
 */
const Whiteboard = ({
    widgets,
    filter,
    pinnedIds,
    onTogglePin,
    onRemove,
    onAskFollowUp,
    onChangeUnit,
    changesHeld = null,
    onCardInfo,
    focusedId,
    onEditText,
    onEditTitle,
    titles,
    notes,
    onEditNote,
    onRemoveNote,
    initialLayout,
    initialOrder,
    initialPads,
    initialMine,
    onLayoutChange,
    turns,
    replacedIds,
    flyToCardRef,
    boardActionsRef,
    onUndoChange,
    theme,
    views,
    onViewChange,
    ratios,
    onRatioChange,
    pitches,
    onPitchChange,
    shownRows,
    onShownRowsChange,
    onShapesRestore,
    onShare,
    onDownload,
    readOnly = false,
    resizable = false,
    centerSingle = false,
    live,
    prompt,
    page = false,
    unavailable,
    staleLines,
    fromContent,
}: WhiteboardProps) => {
    // Fluid cell: GRID_CELL scaled by the live root font-size. All cell↔px
    // math uses it; `f` scales the raw-px interaction constants (scroll
    // zones, beacon spacing, chart fonts) by the same factor.
    const CELL = useGridCell();
    const f = CELL / GRID_CELL;
    const boardRef = useRef<HTMLDivElement>(null);
    // On a phone the panel covers the sheet anyway, so the card stays put.
    const isPhone = useIsPhone();
    const reserveRight = prompt?.reserveRight ?? 0;
    const selectedId = prompt?.selectedId ?? null;
    const onSelect = prompt?.onSelect;
    const heldId = prompt?.heldId ?? null;
    const panelBeside = prompt?.panelBeside ?? false;
    const litIds = prompt?.litIds;
    const onPoint = prompt?.onPoint;
    const viewPlanIds = prompt?.viewPlanIds;
    const onViewPlan = prompt?.onViewPlan;
    const answering = prompt?.answering ?? null;
    const coming = prompt?.coming;
    const anchors = prompt?.anchors;
    const dockAware = !!prompt;
    // The Prompt sheet's grid starts at its own frame's corner, and its rows
    // wrap to the width the session panel leaves.
    const inset = prompt ? BLOCK_INSET : 0;
    const frame = useMemo(
        () => (inset ? { inset, reserveRight } : undefined),
        [inset, reserveRight],
    );
    const {
        view,
        origin: gridOrigin,
        viewCols,
        moving: widthMoving,
    } = useBoardView(boardRef, CELL, frame);
    // Where cell (0, 0) of the rows sits on the sheet: the grid's origin, and
    // under Prompt the frame's inset in from it.
    const origin = useMemo(
        () =>
            inset ? { x: gridOrigin.x + inset * CELL, y: gridOrigin.y + inset * CELL } : gridOrigin,
        [inset, gridOrigin, CELL],
    );
    // On a phone under Prompt the canvas is one column: each card on a line
    // of its own in reading order, drawn from the rows without changing them
    // (oneColumn), and a touch scrolls the canvas and never drags a card.
    const column = !!prompt && isPhone;
    const {
        slots,
        ghosts,
        claimed,
        redrawn,
        landing,
        rows,
        height,
        settled,
        drawnColumn,
        canUndo,
        fitCard,
        update,
        preview: previewOf,
        settle,
        claimSize,
        raise,
        actions,
    } = useSlots({
        widgets,
        views,
        notes,
        turns,
        initialLayout,
        initialOrder,
        initialPads,
        initialMine,
        fromContent,
        viewCols,
        column,
        onLayoutChange,
        replacedIds,
        shapes: { ratios, pitches: pitches ?? {}, shownRows: shownRows ?? {} },
        onShapesRestore,
        coming,
        anchors,
    });
    const widgetIds = useMemo(() => new Set(widgets.map((widget) => widget.id)), [widgets]);
    // Download Image. The card is found in the document rather than held in
    // a ref: the button that asks for it is rendered inside the very card
    // being photographed, and the sheet already labels each slot with its
    // widget id.
    //
    // A sparkline leaves out the source line, so its image is the readable
    // card instead, drawn out of sight by ReadableImage. One is drawn at a
    // time.
    const [readableImage, setReadableImage] = useState<ReadableImageRequest | null>(null);
    const saveCardImage = (id: string, title: string, readable: ReadableImageRequest | null) => {
        if (readable) {
            setReadableImage((pending) => pending ?? readable);

            return;
        }

        const node = cardNode(id);

        if (!node) {
            return;
        }

        void downloadCardImage(node, cardImageName(title));
    };
    const dragging = useCardDrag({
        boardRef,
        CELL,
        f,
        slots,
        rows,
        cols: viewCols,
        update,
        raise,
        widgetIds,
        column: drawnColumn,
    });
    const pan = usePan(boardRef, column);
    const reduceMotion = usePrefersReducedMotion();
    const { canvasRef: fxCanvasRef, spawnWave } = useShockwave({
        boardRef,
        CELL,
        f,
        origin,
        view,
        theme,
        // The Prompt canvas draws no wave under reduced motion.
        enabled: !centerSingle && !page && !(prompt && reduceMotion),
    });

    const { drag, grab, held } = dragging;
    // While a card is held, the board shows every other card and the marker
    // at the place and size the drop would give them. It is worked out when
    // the target or the board changes, and not as the card moves.
    const dragId = drag?.id;
    const dropTarget = drag?.target;
    const preview = useMemo(
        () =>
            dragId && dropTarget && viewCols
                ? previewOf((state) => moveTo(state, dragId, dropTarget))
                : null,
        [dragId, dropTarget, viewCols, previewOf],
    );
    const marker = drag && preview ? preview.rects[drag.id] : undefined;

    // The card menu offers Move earlier and Move later only while the step
    // changes the rows.
    const moves = useMemo(() => {
        const next: Record<string, { earlier: boolean; later: boolean }> = {};

        for (const id of Object.keys(rows.size)) {
            next[id] = { earlier: step(rows, id, -1) !== rows, later: step(rows, id, 1) !== rows };
        }

        return next;
    }, [rows]);
    // The card a menu move stepped, and the rows before the step. The card
    // is scrolled into view once the rows have changed.
    const followRef = useRef<{ id: string; from: typeof rows } | null>(null);
    const moveCard = (id: string, dir: -1 | 1) => {
        followRef.current = { id, from: rows };
        update((prev) => step(prev, id, dir));
    };
    const { stopGlide } = pan;

    // The px of the view's foot the floating prompt covers: the height of
    // the sheet's foot probe, which the stylesheet sizes to --board-foot.
    const promptCover = (scroller: HTMLElement) =>
        prompt
            ? (scroller.querySelector<HTMLElement>('[data-board-foot]')?.getBoundingClientRect()
                  .height ?? 0)
            : 0;

    useEffect(() => {
        const follow = followRef.current;
        const slot = follow && rows !== follow.from ? slots[follow.id] : undefined;
        const scroller = scrollerOf(boardRef);

        if (!slot || !scroller) {
            return;
        }

        followRef.current = null;

        const top = origin.y + slot.row * CELL;
        const bottom = top + slot.h * CELL;
        // Under Prompt the floating prompt covers the view's foot.
        const visible = scroller.clientHeight - view.overhang - promptCover(scroller);
        const from = scroller.scrollTop;
        // The least scroll that shows the whole card, with a cell of air. A
        // card taller than the view shows its top.
        const to =
            top - CELL < from || bottom - top + 2 * CELL > visible
                ? top - CELL
                : bottom + CELL > from + visible
                  ? bottom + CELL - visible
                  : from;

        if (to === from) {
            return;
        }

        stopGlide();

        const target: ScrollToOptions = {
            top: Math.max(0, to),
            behavior: reduceMotion ? 'auto' : 'smooth',
        };

        // The Prompt canvas moves on its one glide.
        if (prompt) {
            scrollView(scroller, target);
        } else {
            scroller.scrollTo(target);
        }
        // promptCover reads the DOM, and `prompt` only tells the layouts apart.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [rows, slots, origin.y, CELL, view.overhang, reduceMotion, stopGlide]);

    const resizing = useCardResize({
        boardRef,
        CELL,
        f,
        rows,
        cols: viewCols,
        update,
        settle,
        height,
        column: drawnColumn,
    });

    // The scroll that shows a card whole above the prompt, or its top, one
    // cell in, when it is taller than the room. Null when it shows already.
    // `top` overrides the scroll.
    const revealRect = (
        rect: Pick<Rect, 'row' | 'h'>,
        scroller: HTMLElement,
        top?: number,
    ): ScrollToOptions | null => {
        const next =
            top ??
            revealOffset({
                start: origin.y + rect.row * CELL,
                end: origin.y + (rect.row + rect.h) * CELL,
                scroll: scroller.scrollTop,
                size: scroller.clientHeight,
                hidden: promptCover(scroller),
                lead: CELL,
            });

        if (next === null || next === scroller.scrollTop) {
            return null;
        }

        pan.stopGlide();

        return { top: next, behavior: scrollBehavior() };
    };
    // The least scroll that shows an answer beside another question's card, or
    // its top when it is taller than the room. Null when it shows already.
    const revealBlock = ({ top, bottom }: Block, scroller: HTMLElement) =>
        revealRect({ row: top, h: bottom - top }, scroller);
    // The scroll that brings row `row` of the rows to one cell under the top.
    const rowToTop = (row: number) => Math.max(0, origin.y + (row - BLOCK_INSET) * CELL);
    // Whether the card turn `turn` was asked about stands on the board, its
    // replacement included. That turn's answer goes beside it or under its row.
    const anchored = (turn: number | null) => {
        const anchor = turn === null ? undefined : anchors?.[turn];

        return (
            anchor !== undefined &&
            standingFor(
                anchor,
                { has: (id) => !!slots[id] && !slots[id].leaving },
                replacedIds ?? {},
            ) !== null
        );
    };

    useArrivals({
        boardRef,
        slots,
        origin,
        CELL,
        spawnWave,
        busy: () => dragging.isDragging() || pan.isPanning(),
        quiet: (id) => claimed.has(id),
        still: readOnly,
        // Under Prompt a new answer's first row comes to one cell under the
        // top, or moves the least when that row holds another question's card
        // (revealBlock). A card joining rows on show, its turn's placeholders among
        // them, and an answer in the row of the card it was asked about are
        // revealed just clear of the prompt, so that card stays in view. A card that
        // redrew another in its place, naming a placeholder the view went
        // to, is revealed the same way.
        placeView: prompt
            ? (shown, fresh, scroller) => {
                  const again = [...fresh].find((id) => redrawn.has(id));

                  if (again && slots[again]) {
                      return revealRect(slots[again], scroller);
                  }

                  const block = arrivalBlock(shown, slots, fresh);
                  const turn = questionTurn(shown.widget);
                  const isNew = block.isNew && !outlinedTurn(turn, ghosts);

                  if (isNew && block.shares) {
                      return revealBlock(block, scroller);
                  }

                  return revealRect(
                      shown,
                      scroller,
                      isNew && !anchored(turn) ? rowToTop(block.top) : undefined,
                  );
              }
            : undefined,
    });

    // When the running question was sent, and the reader's latest press,
    // wheel, touch or key on the canvas (performance.now()).
    const sentAt = useRef(0);
    const readerAt = useRef(-Infinity);

    useEffect(() => {
        const scroller = scrollerOf(boardRef);

        if (!dockAware || !scroller) {
            return undefined;
        }

        const mark = () => {
            readerAt.current = performance.now();
        };
        const events = ['pointerdown', 'wheel', 'touchstart', 'keydown'] as const;

        events.forEach((name) =>
            scroller.addEventListener(name, mark, { capture: true, passive: true }),
        );

        return () =>
            events.forEach((name) => scroller.removeEventListener(name, mark, { capture: true }));
    }, [dockAware]);

    const [outlineView] = useState(createOutlineView);

    // Whether turn `turn` has a card on the board.
    const landed = (turn: number) =>
        Object.values(slots).some((slot) => !slot.leaving && questionTurn(slot.widget) === turn);

    // A batch of placeholders brings the view to the first of them once, as
    // a new answer's first card does, unless the reader has used the canvas
    // since the question went. A card that lands at its placeholder's corner
    // moves nothing.
    const showGhosts = useEffectEvent((fresh: readonly GhostSlot[]) => {
        const scroller = scrollerOf(boardRef);
        const first = fresh.toSorted((a, b) => a.row - b.row || a.col - b.col)[0];

        if (
            !prompt ||
            !scroller ||
            !first ||
            dragging.isDragging() ||
            pan.isPanning() ||
            readerAt.current >= sentAt.current
        ) {
            return;
        }

        const batch = new Set(fresh.map((ghost) => ghost.key));
        const joins =
            landed(first.turn) ||
            ghosts.some(
                (ghost) => !ghost.expected && ghost.turn === first.turn && !batch.has(ghost.key),
            );
        const block = blockOf(
            fresh.filter((ghost) => ghost.turn === first.turn),
            Object.values(slots).filter((slot) => !slot.leaving),
        );
        const target =
            !joins && block.shares
                ? revealBlock(block, scroller)
                : revealRect(
                      first,
                      scroller,
                      joins || anchored(first.turn) ? undefined : rowToTop(block.top),
                  );

        if (target) {
            // Where the view was heading, when the outline cuts a glide short.
            const from = restingTop(scroller);
            const glide = scrollView(scroller, target);

            outlineView.moved(
                { from, cols: viewCols, at: performance.now(), glide },
                readerAt.current,
            );
        }
    });

    // The outlines of a turn that ends or pauses with no card give back the
    // view they took. It waits for the turn's end because a created card
    // reaches the canvas after its outline goes, and a failed drawing may be
    // drawn again. It reads the props, which the board follows some frames
    // later. Only the outline of a plan that waits (`type` null) outlives the
    // stream, and an announced card is no card yet.
    const giveViewBack = useEffectEvent((ended: number) => {
        const scroller = scrollerOf(boardRef);
        const top = outlineView.ended(ended, initialLayout, {
            drew: widgets.some((widget) => questionTurn(widget) === ended),
            waits: !!coming?.some((card) => card.turn === ended && card.type === null),
            readerAt: readerAt.current,
            cols: viewCols,
        });

        if (scroller && top !== null) {
            scrollView(scroller, { top, behavior: scrollBehavior() });
        }
    });

    // A batch of placeholders moves the view, except one that stands at
    // the corner of an outline the view went to.
    const followGhosts = useEffectEvent(
        (fresh: readonly GhostSlot[], before: readonly GhostSlot[]) => {
            const [first] = fresh;

            if (first?.expected) {
                outlineView.stand(first.turn, initialLayout);
            } else if (
                first &&
                outlineView.replaced(first.turn, initialLayout) &&
                takesOutline(fresh, before) &&
                !landed(first.turn)
            ) {
                return;
            }

            showGhosts(fresh);
        },
    );

    // Each batch of placeholders that appears is announced once. A batch is
    // the placeholders standing that the board did not hold standing before,
    // by rows id, which holds the turn. A placeholder that leaves is
    // forgotten, so the same id standing again later is a batch again. An
    // expected card's outline is a guess. It counts once its turn looks for
    // data, so until then it moves nothing, and it is not announced.
    const seenGhosts = useRef<Set<string>>(new Set());
    // The placeholders of the render before.
    const lastGhosts = useRef<readonly GhostSlot[]>([]);
    const noticeTimer = useRef(0);
    // The words for the latest batch, and the placeholders standing when it
    // came. The status reads them only while no other placeholder stands, so
    // it never shows a notice written for an earlier batch, and it is empty
    // for the pause before the words go in, so words that read like the
    // last batch's are heard again.
    const [notice, setNotice] = useState<{ words: string; keys: ReadonlySet<string> } | null>(null);

    useEffect(() => {
        const before = lastGhosts.current;

        lastGhosts.current = ghosts;

        const standing = ghosts.filter(
            (ghost) => !ghost.leaving && (!ghost.expected || ghost.sought),
        );
        const keys = new Set(standing.map((ghost) => ghost.key));
        const fresh = standing.filter((ghost) => !seenGhosts.current.has(ghost.key));

        for (const key of seenGhosts.current) {
            if (!keys.has(key)) {
                seenGhosts.current.delete(key);
            }
        }

        if (fresh.length === 0) {
            return;
        }

        for (const ghost of fresh) {
            seenGhosts.current.add(ghost.key);
        }

        followGhosts(fresh, before);

        const announced = fresh.filter((ghost) => !ghost.expected);

        if (announced.length === 0) {
            return;
        }

        const words = comingNotice(announced);

        window.clearTimeout(noticeTimer.current);
        noticeTimer.current = window.setTimeout(() => setNotice({ words, keys }), NOTICE_GAP_MS);
    }, [ghosts]);

    useEffect(() => () => window.clearTimeout(noticeTimer.current), []);

    // The sheet's foot never shortens: the prompt's height falls as its reply
    // sheet folds, and a shorter sheet would clamp a scroll that has already
    // come to rest back by the difference. A new question and a resized window
    // start the hold again.
    const heldSheet = useRef(0);
    const footHold = useRef(0);
    const holdFoot = useEffectEvent((restart = false) => {
        const board = boardRef.current;
        const probe = board?.querySelector<HTMLElement>('[data-board-foot]');

        if (!board || !probe) {
            return;
        }

        const footHeight = probe.getBoundingClientRect().height;

        footHold.current = restart ? footHeight : Math.max(footHold.current, footHeight);
        board.style.setProperty('--board-foot-held', `${footHold.current}px`);
    });

    useEffect(() => {
        const probe = boardRef.current?.querySelector<HTMLElement>('[data-board-foot]');

        if (!dockAware || !probe) {
            return undefined;
        }

        holdFoot();

        const watch = new ResizeObserver(() => holdFoot());
        // A window of another size starts the hold again.
        const resized = () => holdFoot(true);

        watch.observe(probe);
        window.addEventListener('resize', resized);

        return () => {
            watch.disconnect();
            window.removeEventListener('resize', resized);
        };
    }, [dockAware]);

    // The live cards when the turn being answered began, to tell which
    // landed in it.
    const turnStart = useRef<ReadonlySet<string> | null>(null);
    const liveIds = useEffectEvent(
        () =>
            new Set(
                Object.entries(slots)
                    .filter(([, slot]) => !slot.leaving)
                    .map(([id]) => id),
            ),
    );
    const markTurn = useEffectEvent(() => {
        sentAt.current = performance.now();
        heldSheet.current = 0;
        holdFoot(true);
        turnStart.current = liveIds();
    });
    const showReply = useEffectEvent((before: ReadonlySet<string>) => {
        const scroller = scrollerOf(boardRef);

        if (!scroller || dragging.isDragging() || pan.isPanning()) {
            return;
        }

        const block = replyBlock(slots, before);

        if (!block) {
            return;
        }

        if (block.shares) {
            const target = revealBlock(block, scroller);

            if (target) {
                scrollView(scroller, target);
            }

            return;
        }

        // An answer under the card it was asked about shows its first card
        // clear of the prompt, which keeps the card asked about in view.
        const beside = Object.entries(slots)
            .filter(
                ([id, slot]) =>
                    !slot.leaving && !before.has(id) && anchored(questionTurn(slot.widget)),
            )
            .map(([, slot]) => slot)
            .toSorted((a, b) => a.row - b.row || a.col - b.col)[0];

        if (beside) {
            const target = revealRect(beside, scroller);

            if (target) {
                scrollView(scroller, target);
            }

            return;
        }

        pan.stopGlide();
        scrollView(scroller, { top: rowToTop(block.top), behavior: scrollBehavior() });
    });

    // Each change of the turn being answered closes the turn that ended and
    // marks the one that started, also when one follows the other with no
    // idle render between. A turn's last cards join the rows a frame after
    // they arrive (useSlots), so its end moves the view two frames later,
    // and a turn that started in the same change counts its cards from
    // then. A later change leaves a pending end in place.
    const markedTurn = useRef<number | null>(null);
    const replyFrames = useRef<Set<number>>(new Set());

    useEffect(() => {
        const ended = markedTurn.current;

        if (!dockAware || ended === answering) {
            return;
        }

        const before = turnStart.current;
        const started = answering;

        markedTurn.current = started;

        if (started !== null) {
            markTurn();
        }

        if (ended === null || !before) {
            return;
        }

        const frames = replyFrames.current;
        const outer = requestAnimationFrame(() => {
            frames.delete(outer);

            const inner = requestAnimationFrame(() => {
                frames.delete(inner);
                showReply(before);
                giveViewBack(ended);

                if (started !== null && markedTurn.current === started) {
                    turnStart.current = liveIds();
                }
            });

            frames.add(inner);
        });

        frames.add(outer);
    }, [answering, dockAware]);

    useEffect(() => {
        const frames = replyFrames.current;

        return () => frames.forEach((frame) => cancelAnimationFrame(frame));
    }, []);

    // The held card comes into view on the rows as they come to rest at the
    // width on show (heldReveal.ts).
    const [heldReveal] = useState(createHeldReveal);
    const atRest = settled && !widthMoving;
    const revealHeld = useEffectEvent((waited = false) => {
        const slot = heldId ? slots[heldId] : undefined;
        const scroller = scrollerOf(boardRef);
        const goes = heldReveal.take({
            atRest,
            waited,
            readerAt: readerAt.current,
            busy: dragging.isDragging() || pan.isPanning() || resizing.floor !== null,
        });

        if (!goes || !slot || slot.leaving || !scroller) {
            return;
        }

        const target = revealRect(slot, scroller);

        if (target) {
            scrollView(scroller, target);
        }
    });

    useEffect(() => {
        const held = {
            id: heldId,
            cols: viewCols,
            beside: panelBeside,
            reserved: reserveRight > 0,
        };

        if (heldReveal.drawn(held, performance.now())) {
            outlineView.jumped();
        }

        revealHeld();
    }, [heldId, viewCols, panelBeside, reserveRight, atRest, heldReveal, outlineView]);

    // A card that never measures itself, or a width that never changes, holds
    // the reveal up no longer. A width on its way still commits or comes back.
    useEffect(() => {
        if (!heldId || widthMoving) {
            return undefined;
        }

        const timer = window.setTimeout(() => revealHeld(true), REVEAL_WAIT_MS);

        return () => window.clearTimeout(timer);
    }, [heldId, viewCols, widthMoving]);

    const { pointLater, unpoint, menuOpenChange, menuOpen, pointedId, forgetGone } =
        usePointing(onPoint);

    // The press a click finishes, for selection.
    const pressRef = useRef<{
        target: SelectTarget;
        x: number;
        y: number;
        closedMenu: boolean;
    } | null>(null);

    // A card that leaves the sheet stops being pointed at, and its menu,
    // which unmounts with it, stops counting as open.
    useEffect(() => {
        const isLive = (id: string) => !!slots[id] && !slots[id].leaving;
        const id = pointedId();

        if (id !== null && !isLive(id)) {
            unpoint(id);
        }

        forgetGone(isLive);
    }, [slots, pointedId, unpoint, forgetGone]);

    useFilterFly({ boardRef, filter, slots, views, origin, view, CELL, stopGlide: pan.stopGlide });

    const flyTo = (cy: number) => {
        const scroller = scrollerOf(boardRef);

        outlineView.jumped();
        heldReveal.jumped();

        // The Prompt canvas moves on its one glide, which also honours
        // reduced motion.
        if (prompt && scroller) {
            pan.stopGlide();
            scrollView(scroller, {
                top: flyTarget({
                    cx: 0,
                    cy,
                    view,
                    max: { left: 0, top: scroller.scrollHeight - scroller.clientHeight },
                }).top,
                behavior: scrollBehavior(),
            });

            return;
        }

        pan.flyTo(cy, view.height);
    };

    // Fly to a card by id (Activity's "View on whiteboard", the chat chips),
    // published to the parent through the ref.
    useEffect(() => {
        if (!flyToCardRef) {
            return;
        }

        flyToCardRef.current = (id: string) => {
            const slot = slots[id];

            if (!slot) {
                return;
            }

            flyTo(origin.y + (slot.row + slot.h / 2) * CELL);
        };

        return () => {
            flyToCardRef.current = null;
        };
    });

    // Tidy, Undo and Gather, published to the parent through the ref.
    useEffect(() => {
        if (!boardActionsRef) {
            return undefined;
        }

        boardActionsRef.current = actions;

        return () => {
            boardActionsRef.current = null;
        };
    });

    useEffect(() => {
        if (!onUndoChange) {
            return undefined;
        }

        onUndoChange(canUndo);

        return () => onUndoChange(false);
    }, [canUndo, onUndoChange]);

    const titleOf = (widget: Widget) => titles[widget.id] ?? widgetTitle(widget);
    const dimKind = filter ? FILTER_KIND[filter] : undefined;
    const beacons = computeBeacons({ slots, view, origin, CELL, f, dimKind, views, titleOf });
    const liveCount = Object.values(slots).filter((other) => !other.leaving).length;
    const standingGhosts = ghosts.filter((ghost) => !ghost.leaving && !ghost.expected);
    const titledIds = titledGhosts(standingGhosts);
    const sheetHeight =
        origin.y + (Math.max(height, preview?.height ?? 0, resizing.floor ?? 0) + GAP) * CELL;

    // From one question to the next the Prompt sheet keeps the tallest height
    // it reached. A card that lands shorter than the room it was given, or an
    // old card that leaves, would otherwise clamp a scroll that has come to
    // rest back by the difference. Set before the browser lays the change
    // out.
    useLayoutEffect(() => {
        if (!dockAware) {
            return;
        }

        heldSheet.current = Math.max(heldSheet.current, sheetHeight);
        boardRef.current?.style.setProperty('--sheet-held', `${heldSheet.current}px`);
    });

    return (
        <div
            ref={boardRef}
            className={classNames(
                styles.board,
                pan.panning && styles.boardPanning,
                dockAware && styles.boardPrompt,
                page && styles.boardPage,
            )}
            data-page={page ? '' : undefined}
            // As wide as the view, and as tall as the rows with a cell of air
            // below; under Prompt, with the prompt's foot below that.
            // min-height covers the empty state.
            style={{
                height: dockAware
                    ? `calc(max(${sheetHeight}px, var(--sheet-held, 0px)) + max(var(--board-foot), var(--board-foot-held, 0px)))`
                    : sheetHeight,
            }}
            {...(onSelect && {
                // Pointer capture can retarget the click that ends a press
                // (a pan on touch), so the press decides what it selects.
                // Presses in a portalled menu reach here through React and
                // are not the board's.
                onPointerDownCapture: (event: React.PointerEvent<HTMLDivElement>) => {
                    const target = event.target;

                    pressRef.current =
                        target instanceof Element && event.currentTarget.contains(target)
                            ? {
                                  target: selectTarget(target, event.nativeEvent),
                                  x: event.clientX,
                                  y: event.clientY,
                                  closedMenu: menuOpen(),
                              }
                            : null;
                },
            })}
            {...(!page && {
                onPointerDown: pan.startPan,
                onPointerMove: pan.movePan,
                onPointerUp: pan.endPan,
                onPointerCancel: pan.endPan,
            })}
            // Test rig for the arrival shockwave: on the classic canvas a plain
            // click on the empty sheet (no pan, no card, no interactive
            // target) ripples from wherever you clicked.
            onClick={(event) => {
                const press = pressRef.current;

                pressRef.current = null;

                // A keyboard click (detail 0) is the select toggle's own. A
                // press that moved dragged the card, panned the sheet or
                // selected text.
                if (onSelect && press && event.detail > 0) {
                    const next = selectionAfter({
                        target: press.target,
                        moved:
                            Math.hypot(event.clientX - press.x, event.clientY - press.y) >=
                            DRAG_THRESHOLD,
                        closedMenu: press.closedMenu,
                        selected: selectedId,
                    });

                    if (next !== undefined) {
                        onSelect(next);
                    }
                }

                const target = event.target as HTMLElement;

                if (
                    pan.panMoved() ||
                    pan.panFromCard() ||
                    target.closest(
                        'article, button, a, input, textarea, select, [data-card-box], [data-beacon], [data-nowave]',
                    )
                ) {
                    return;
                }

                // On the Prompt canvas a press on the empty sheet clears the
                // selection, and draws no ripple.
                if (dockAware) {
                    return;
                }

                const rect = event.currentTarget.getBoundingClientRect();

                spawnWave(
                    (event.clientX - rect.left - origin.x) / CELL,
                    (event.clientY - rect.top - origin.y) / CELL,
                );
            }}
        >
            {!page && <BeaconLayer beacons={beacons} onFly={flyTo} clearPrompt={dockAware} />}

            {dockAware && (
                <span className={styles.footProbe} data-board-foot="" aria-hidden="true" />
            )}

            {!page && (
                <div
                    className={styles.gridLayer}
                    style={{ top: gridOrigin.y - CELL, left: gridOrigin.x - CELL }}
                >
                    <GridPattern variant="light" cell={CELL} />
                </div>
            )}

            {/* The effects canvas — shockwaves draw here procedurally (one
                2D surface instead of hundreds of animated DOM cells). */}
            {!page && (
                <div className={styles.fxLayer}>
                    <canvas
                        ref={fxCanvasRef}
                        className={styles.fxCanvas}
                        style={{ width: view.width, height: view.height }}
                        aria-hidden="true"
                    />
                </div>
            )}

            {/* Where the held card lands if it is let go now. */}
            {marker && (
                <span
                    className={styles.marker}
                    aria-hidden="true"
                    style={{
                        translate: `${origin.x + marker.col * CELL}px ${origin.y + marker.row * CELL}px`,
                        width: marker.w * CELL,
                        height: marker.h * CELL,
                    }}
                />
            )}

            {/* The cards on their way stand as outlines in the rows, moving
                with them, at the size their cards will take. They take no
                pointer, focus or menu, and the status below announces each
                batch once. An expected card's outline is a guess and is not
                announced. */}
            {ghosts.map((ghost) => (
                <ComingOutline
                    key={ghost.mark}
                    ghost={ghost}
                    // A standing outline parts around a held card as the
                    // cards do.
                    at={(!ghost.leaving && preview?.rects[ghost.key]) || ghost}
                    origin={origin}
                    cell={CELL}
                    titled={titledIds.has(ghost.id)}
                />
            ))}
            {prompt && (
                <span role="status" className={styles.comingStatus}>
                    {notice &&
                    standingGhosts.length > 0 &&
                    standingGhosts.every((ghost) => notice.keys.has(ghost.key))
                        ? notice.words
                        : ''}
                </span>
            )}

            {/* Slot-driven (not props-driven) so a removed card keeps its DOM
                node through the leaving fade, since each slot carries its
                widget. */}
            {Object.values(slots).map((slot) => {
                const { widget } = slot;
                const isLeaving = !!slot.leaving;
                const isDragged = drag?.id === widget.id;
                // A one-card share shows the card in the middle of the view,
                // a display position, and the slot itself is untouched.
                const centred =
                    centerSingle && liveCount === 1 && view.width && view.height
                        ? {
                              col: Math.max(0, Math.floor((view.width / CELL - slot.w) / 2)),
                              row: Math.max(0, Math.floor((view.height / CELL - slot.h) / 2)),
                          }
                        : null;
                // The dragged card rides from where it was lifted. The others
                // take their place in the preview.
                const at =
                    (isDragged && held) ||
                    centred ||
                    (!isLeaving && preview?.rects[widget.id]) ||
                    slot;
                const x = origin.x + at.col * CELL + (isDragged && drag ? drag.dx : 0);
                const y = origin.y + at.row * CELL + (isDragged && drag ? drag.dy : 0);
                const box = (!isDragged && !isLeaving && preview?.rects[widget.id]) || slot;
                const title = titleOf(widget);
                const {
                    view: cardView,
                    choices,
                    chartSource,
                } = resolveCardView(widget, views[widget.id]);
                const isText = widget.kind === 'text';
                const size = rows.size[widget.id];
                // A note's height follows its content, and so does a table's
                // that shows every row at one height (it reports no shape),
                // so their grip changes the width alone.
                const widthOnly =
                    isText ||
                    (effectiveKind(widget, cardView ?? undefined) === 'table' &&
                        !shapedAt(rows, widget.id, slot.w));
                const dimmed = !!dimKind && effectiveKind(widget, views[widget.id]) !== dimKind;
                const noted = !isText && !!notes[widget.id];
                // The chart a sparkline card draws, for its image (ReadableImage).
                const sparkSource =
                    cardView && isSparkline(widget, cardView, size?.w ?? slot.w, noted)
                        ? chartSource
                        : null;
                const unitOffer =
                    onChangeUnit && !readOnly && !isLeaving ? cardUnitOffer(widget) : null;
                const extras: CardExtras = {
                    pinned: pinnedIds.includes(widget.id),
                    title,
                    view: cardView,
                    viewChoices: choices,
                    onPin: () => onTogglePin(widget.id),
                    onRemove: () => onRemove(widget.id),
                    onAsk: () => onAskFollowUp(widget.id, title),
                    unitOffer,
                    onChangeUnit:
                        unitOffer && onChangeUnit ? (unit) => onChangeUnit(widget.id, unit) : null,
                    unitHeld: unitOffer ? changesHeld : null,
                    onInfo: isText ? null : () => onCardInfo(widget.id),
                    onDownload:
                        onDownload && cardRefOf(widget) ? () => onDownload(widget.id) : null,
                    // Every kind of card photographs the same way, a text
                    // card included — it is the card's own face, not its
                    // data, so there is nothing to have or lack.
                    onDownloadImage:
                        isLeaving || readOnly
                            ? null
                            : () =>
                                  saveCardImage(
                                      widget.id,
                                      title,
                                      sparkSource && cardView
                                          ? {
                                                widget,
                                                view: cardView,
                                                chartSource: sparkSource,
                                                ratio: ratios[widget.id],
                                                extras,
                                                name: cardImageName(title),
                                            }
                                          : null,
                                  ),
                    onEdit: isText ? () => onEditText(widget.id) : () => onEditTitle(widget.id),
                    editLabel: isText ? 'Edit Card' : 'Edit Title',
                    note: isText ? undefined : notes[widget.id],
                    onNote: isText ? null : () => onEditNote(widget.id),
                    onRemoveNote: isText ? null : () => onRemoveNote(widget.id),
                    onView: (next) => onViewChange(widget.id, next),
                    onShare: onShare && !readOnly ? () => onShare(widget.id) : null,
                    move:
                        readOnly || isLeaving || !moves[widget.id]
                            ? undefined
                            : {
                                  earlier: moves[widget.id].earlier
                                      ? () => moveCard(widget.id, -1)
                                      : null,
                                  later: moves[widget.id].later
                                      ? () => moveCard(widget.id, 1)
                                      : null,
                              },
                    readOnly,
                    live: cardLiveOf(live, widget.id),
                    staleLine: staleLines?.[widget.id] ?? faceStaleLine(widget, live),
                    onViewPlan:
                        onViewPlan && !readOnly && viewPlanIds?.has(widget.id)
                            ? () => onViewPlan(widget.id)
                            : null,
                    menuFit: !!onViewPlan,
                    ...((onSelect || onPoint) && {
                        onMenuOpenChange: (open: boolean) => menuOpenChange(widget.id, open),
                    }),
                };
                const selected = !!onSelect && selectedId === widget.id;
                const pointable = !!onPoint && !isLeaving;

                const focused = widget.id === focusedId && !isPhone;
                // A focused card is placed by the stylesheet (centred on the
                // window, over the dim), so the canvas' own coordinates, stack
                // order and drag offset all step aside; portalled out of the
                // canvas it also leaves the theme scope, so it carries it.
                const place: Record<string, string | number> = focused
                    ? themeVars(theme)
                    : { translate: `${x}px ${y}px`, zIndex: slot.z };
                const slotNode = (
                    <div
                        key={widget.id}
                        className={classNames(
                            styles.slot,
                            isDragged && styles.slotDragging,
                            isLeaving && styles.slotLeaving,
                            dimmed && styles.slotDimmed,
                            focused && styles.slotFocused,
                        )}
                        // The card's own module reads these (lift tint, inert
                        // when filtered out).
                        data-card-id={widget.id}
                        // Over the dim it is outside the board, and keeps its page form.
                        data-page={page ? '' : undefined}
                        data-dragging={isDragged ? '' : undefined}
                        data-dimmed={dimmed ? '' : undefined}
                        style={
                            {
                                ...place,
                                width: box.w * CELL,
                                height: box.h * CELL,
                                '--tilt': isDragged && drag ? `${drag.tilt}deg` : '0deg',
                                ...(grab?.id === widget.id && {
                                    '--grab-x': `${grab.x}px`,
                                    '--grab-y': `${grab.y}px`,
                                }),
                            } as React.CSSProperties
                        }
                    >
                        {/* The box carries the lift transform (tilt + scale),
                            so the resize grip rides along with the card
                            instead of hanging off the static slot.

                            A press anywhere but a control moves the card
                            (cardPress.ts). A press that does not move clicks,
                            and under Prompt selects the card.
                            Only a fading card cannot be dragged. Pinned ones
                            still can, since the pin guards against INCOMING
                            widgets, not the user. */}
                        <div
                            className={styles.cardBox}
                            data-card-box=""
                            // A card that comes in an outline's place takes
                            // over from its sketch (Card and TableCard's
                            // styles). The mark goes once the wipe has run, so
                            // content that mounts again does not replay it.
                            data-landed={landing[widget.id] === undefined ? undefined : ''}
                            // Read by cardPress.ts and the cursors: a read-only
                            // card or a fading one is not draggable, so a press
                            // on it pans the board.
                            data-draggable={!isLeaving && !readOnly ? '' : undefined}
                            data-selected={selected ? '' : undefined}
                            data-held={heldId === widget.id ? '' : undefined}
                            data-lit={litIds?.includes(widget.id) ? '' : undefined}
                            {...(pointable && {
                                onPointerEnter: (event: React.PointerEvent) => {
                                    if (event.pointerType !== 'touch') {
                                        pointLater(widget.id);
                                    }
                                },
                                onPointerLeave: () => unpoint(widget.id),
                                onFocus: () => pointLater(widget.id),
                                onBlur: (event: React.FocusEvent) => {
                                    if (!event.currentTarget.contains(event.relatedTarget)) {
                                        unpoint(widget.id);
                                    }
                                },
                            })}
                            {...(!isLeaving &&
                                !readOnly && {
                                    onPointerDown: dragging.startDrag(widget.id),
                                    onMouseDown: dragging.holdSelection,
                                    onPointerMove: pointable
                                        ? (event: React.PointerEvent<HTMLElement>) => {
                                              // Movement restarts the rest until
                                              // the card is pointed at.
                                              if (event.pointerType !== 'touch') {
                                                  pointLater(widget.id);
                                              }

                                              dragging.moveDrag(event);
                                          }
                                        : dragging.moveDrag,
                                    onPointerUp: dragging.endDrag(true),
                                    onPointerCancel: dragging.endDrag(false),
                                })}
                        >
                            {/* The card's selection toggle: the keyboard's
                                way to select it, and what a screen reader
                                reads its state from. A pointer selects by
                                pressing the card (the board's click). */}
                            {onSelect && !readOnly && !isLeaving && (
                                <button
                                    type="button"
                                    className={styles.selectToggle}
                                    // The shell focuses a card by this hook.
                                    data-card-select=""
                                    aria-pressed={selected}
                                    aria-label={title}
                                    data-no-export=""
                                    onClick={() => onSelect(selected ? null : widget.id)}
                                />
                            )}
                            {!isLeaving &&
                                (!readOnly || resizable) &&
                                resizing.canResize(widget.id) && (
                                    <span
                                        className={classNames(
                                            styles.resizeGrip,
                                            widthOnly && styles.resizeGripWidth,
                                        )}
                                        data-nowave=""
                                        data-no-drag=""
                                        onPointerDown={resizing.startResize(widget.id, {
                                            widget,
                                            view: cardView,
                                            widthOnly,
                                            noted,
                                        })}
                                        onPointerMove={resizing.moveResize}
                                        onPointerUp={resizing.endResize}
                                        onPointerCancel={resizing.endResize}
                                    >
                                        <svg viewBox="0 0 10 10" aria-hidden="true">
                                            <path d="M2.5 9 9 2.5M6 9 9 6" />
                                        </svg>
                                    </span>
                                )}
                            {unavailable?.[widget.id] ? (
                                <UnavailableCard
                                    title={title}
                                    message={unavailable[widget.id]}
                                    extras={readOnly ? undefined : extras}
                                />
                            ) : (
                                <CardBody
                                    widget={widget}
                                    view={cardView}
                                    chartSource={chartSource}
                                    scale={f}
                                    theme={theme}
                                    widthCells={slot.w}
                                    ownWidth={size?.w}
                                    heightCells={slot.h}
                                    // A loaded height is read at the card's own
                                    // width, as an ask is.
                                    loadedCells={size && slot.w === size.w ? size.saved : undefined}
                                    onFit={(report) => fitCard(widget.id, report)}
                                    // A card drawn narrower than its own width
                                    // would answer an ask at the drawn width, so
                                    // the ask is answered when the view widens.
                                    ask={size && slot.w === size.w ? size.ask : undefined}
                                    ratio={ratios[widget.id]}
                                    onRatio={(ratio) => onRatioChange(widget.id, ratio)}
                                    pitch={pitches?.[widget.id]}
                                    onPitch={
                                        onPitchChange
                                            ? (pitch) => onPitchChange(widget.id, pitch)
                                            : undefined
                                    }
                                    shown={shownRows?.[widget.id]}
                                    onShown={
                                        onShownRowsChange
                                            ? (count, by) => {
                                                  // A press on the control is the
                                                  // reader's change, and the answer
                                                  // to an ask follows the grip or
                                                  // Tidy, which keep their own Undo.
                                                  if (by === 'press') claimSize(widget.id);
                                                  onShownRowsChange(widget.id, count);
                                              }
                                            : undefined
                                    }
                                    extras={extras}
                                />
                            )}
                        </div>
                    </div>
                );

                // The canvas layer is panned with a transform, which makes
                // even `position: fixed` resolve against it — so the focused
                // card is hung off the body instead, next to the panel's own
                // portal, and centres on the window like the dim does.
                return focused ? createPortal(slotNode, document.body, widget.id) : slotNode;
            })}

            {readableImage && (
                <ReadableImage
                    request={readableImage}
                    scale={f}
                    theme={theme}
                    cell={CELL}
                    onDone={() => setReadableImage(null)}
                />
            )}
        </div>
    );
};

export default Whiteboard;
