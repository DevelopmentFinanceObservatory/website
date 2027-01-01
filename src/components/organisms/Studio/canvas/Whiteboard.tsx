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

export type BoardActions = {
    tidy: () => BoardChange;
    undo: () => BoardChange;
    gather: (ids: string[]) => BoardChange;
    canGather: (ids: string[]) => boolean;
};

// The pause between emptying the placeholders' status and filling it, so that a batch that reads
// like the last is heard again.
const NOTICE_GAP_MS = 60;

// The longest wait, in ms, for the rows to come to rest before the held card is brought into view.
const REVEAL_WAIT_MS = 1000;

const scrollBehavior = (): ScrollBehavior =>
    window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';

/** What the Prompt layout adds to the canvas. A prompt floats over the canvas's foot (`--dock-rest`
 *  and `--dock-current` on an ancestor), so the sheet runs on below its last row and the beacons
 *  and the view's moves keep clear of it. */
export type PromptCanvas = {
    reserveRight: number;
    // The selected card, whose value the parent owns. With `onSelect` each card is a toggle, and a
    // press on the empty sheet clears.
    selectedId: string | null;
    onSelect: (id: string | null) => void;
    heldId: string | null;
    panelBeside: boolean;
    litIds: readonly string[];
    // The card the pointer or keyboard focus rests on, after `POINT_REST_MS`. Null at once when it
    // leaves. Silent while a card menu is open.
    onPoint: (id: string | null) => void;
    viewPlanIds: ReadonlySet<string>;
    onViewPlan: (id: string) => void;
    // The page turn of the question being answered, or null while none is. One turn can follow
    // another with no idle render between (a queued question), so turns are told apart by number.
    answering: number | null;
    coming: readonly Coming[];
    // The card each question was asked about, by turn: the one selected when the question was sent.
    // A turn with nothing on the board goes to that card's row.
    anchors: Readonly<Record<number, string>>;
};

export type WhiteboardProps = {
    widgets: Widget[];
    filter?: string;
    pinnedIds: string[];
    onTogglePin: (id: string) => void;
    onRemove: (id: string) => void;
    onAskFollowUp: (id: string, title: string) => void;
    // Absent on a sheet where no turn can run.
    onChangeUnit?: (id: string, unit: UnitChoice) => void;
    changesHeld?: string | null;
    onCardInfo: (id: string) => void;
    focusedId?: string | null;
    onEditText: (id: string) => void;
    onEditTitle: (id: string) => void;
    titles: Record<string, string>;
    notes: Record<string, string>;
    onEditNote: (id: string) => void;
    onRemoveNote: (id: string) => void;
    // A restored conversation's saved board. The cards it names take their saved places, by the
    // saved rows when it has them and by the rects otherwise. Read once each time it changes.
    initialLayout?: CardLayout;
    initialOrder?: string[][][];
    initialPads?: Record<string, number>;
    initialMine?: ReaderMarks;
    onLayoutChange?: (saved: SavedBoard) => void;
    turns: Record<string, number>;
    // Cards that replaced another in its slot, new id → old id: each keeps the old card's place and
    // size.
    replacedIds?: Record<string, string>;
    flyToCardRef?: MutableRefObject<((id: string) => void) | null>;
    boardActionsRef?: MutableRefObject<BoardActions | null>;
    // Called with true when the board gains a snapshot Undo can restore, and with false when it
    // drops it.
    onUndoChange?: (available: boolean) => void;
    // Chart.js and the shockwave need hex values. The SCSS reads the matching `--th-*` variables.
    theme: ThemeDerived;
    views: Record<string, CardView>;
    onViewChange: (id: string, view: CardView) => void;
    // Per-card plot ratio, owned by the parent so that it persists and a share has it.
    ratios: Record<string, number>;
    onRatioChange: (id: string, ratio: number) => void;
    pitches?: Record<string, number>;
    onPitchChange?: (id: string, pitch: number) => void;
    shownRows?: Record<string, number>;
    onShownRowsChange?: (id: string, rows: number) => void;
    onShapesRestore?: (shapes: CardShapes) => void;
    onShare?: (id: string) => void;
    onDownload?: (id: string) => void;
    // A shared or embedded sheet: panning, tooltips and legends still work.
    readOnly?: boolean;
    // A read-only sheet whose cards may still be resized (a share page). The sizes are the viewer's
    // alone, since a share has no conversation to save them to.
    resizable?: boolean;
    centerSingle?: boolean;
    // Each data card's refresh state, with the share's id and creation time. Absent for a snapshot
    // and in the owner's Studio.
    live?: LiveCanvas;
    prompt?: PromptCanvas;
    // A read-only sheet laid out whole in a page that does the scrolling: it neither pans nor draws
    // a grid or waves, and its text can be selected.
    page?: boolean;
    unavailable?: Readonly<Record<string, string>>;
    // What a card says of data that may not be the latest, where the live canvas's words
    // (`faceStaleLine`) are not enough.
    staleLines?: Readonly<Record<string, string>>;
    fromContent?: readonly string[];
};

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
    // Fluid cell: `GRID_CELL` scaled by the live root font-size. All cell to px maths uses it, and
    // `f` scales the raw-px interaction constants by the same factor.
    const CELL = useGridCell();
    const f = CELL / GRID_CELL;
    const boardRef = useRef<HTMLDivElement>(null);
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
    const origin = useMemo(
        () =>
            inset ? { x: gridOrigin.x + inset * CELL, y: gridOrigin.y + inset * CELL } : gridOrigin,
        [inset, gridOrigin, CELL],
    );
    // On a phone under Prompt the canvas is one column, drawn from the rows without changing them
    // (`oneColumn`), and a touch scrolls the canvas and never drags a card.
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
    // The card is found in the document, since the button that asks for its image is inside the
    // card being photographed. A sparkline leaves out the source line, so its image is the readable
    // card, drawn out of sight by ReadableImage.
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
        enabled: !centerSingle && !page && !(prompt && reduceMotion),
    });

    const { drag, grab, held } = dragging;
    // Worked out when the target or the board changes, and not as the card moves.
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

    const moves = useMemo(() => {
        const next: Record<string, { earlier: boolean; later: boolean }> = {};

        for (const id of Object.keys(rows.size)) {
            next[id] = { earlier: step(rows, id, -1) !== rows, later: step(rows, id, 1) !== rows };
        }

        return next;
    }, [rows]);
    const followRef = useRef<{ id: string; from: typeof rows } | null>(null);
    const moveCard = (id: string, dir: -1 | 1) => {
        followRef.current = { id, from: rows };
        update((prev) => step(prev, id, dir));
    };
    const { stopGlide } = pan;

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
        const visible = scroller.clientHeight - view.overhang - promptCover(scroller);
        const from = scroller.scrollTop;
        // The least scroll that shows the whole card, with a cell of air. A card taller than the
        // view shows its top.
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

    // The scroll that shows a card whole above the prompt, or its top, one cell in, when it is
    // taller than the room. Null when it shows already. `top` overrides the scroll.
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
    const revealBlock = ({ top, bottom }: Block, scroller: HTMLElement) =>
        revealRect({ row: top, h: bottom - top }, scroller);
    const rowToTop = (row: number) => Math.max(0, origin.y + (row - BLOCK_INSET) * CELL);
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
        // Under Prompt a new answer's first row comes to one cell under the top, or moves the least
        // when that row has another question's card. A card joining rows on show, an answer in the
        // row of the card it was asked about, and a card that redrew another are revealed just
        // clear of the prompt.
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

    const landed = (turn: number) =>
        Object.values(slots).some((slot) => !slot.leaving && questionTurn(slot.widget) === turn);

    // A batch of placeholders brings the view to the first of them once, as a new answer's first
    // card does, unless the reader has used the canvas since the question went. A card that lands
    // at its placeholder's corner moves nothing.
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

    // The outlines of a turn that ends or pauses with no card give back the view they took. It
    // waits for the turn's end because a created card reaches the canvas after its outline goes,
    // and a failed drawing may be drawn again. It reads the props, which the board follows some
    // frames later.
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

    // A batch of placeholders moves the view, except one that stands at the corner of an outline
    // the view went to.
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

    // Each batch of placeholders that appears is announced once. One that leaves is forgotten, so
    // the same id standing again later is a batch again. An expected card's outline is a guess: it
    // moves nothing until its turn looks for data, and it is not announced.
    const seenGhosts = useRef<Set<string>>(new Set());
    const lastGhosts = useRef<readonly GhostSlot[]>([]);
    const noticeTimer = useRef(0);
    // The words for the latest batch, and the placeholders standing when it came. The status reads
    // them only while no other placeholder stands, so it never shows a notice written for an
    // earlier batch.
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

    // The sheet's foot never shortens as the prompt's reply sheet folds, since a shorter sheet
    // would clamp a scroll that has come to rest back by the difference. A new question and a
    // resized window start the hold again.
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
        const resized = () => holdFoot(true);

        watch.observe(probe);
        window.addEventListener('resize', resized);

        return () => {
            watch.disconnect();
            window.removeEventListener('resize', resized);
        };
    }, [dockAware]);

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

        // An answer under the card it was asked about shows its first card clear of the prompt,
        // which keeps the card asked about in view.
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

    // Each change of the turn being answered closes the turn that ended and marks the one that
    // started, also when no idle render falls between. A turn's last cards join the rows a frame
    // after they arrive (`useSlots`), so its end moves the view two frames later. A later change
    // leaves a pending end in place.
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

    // The held card comes into view on the rows as they come to rest at the width on show
    // (`heldReveal.ts`).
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

    useEffect(() => {
        if (!heldId || widthMoving) {
            return undefined;
        }

        const timer = window.setTimeout(() => revealHeld(true), REVEAL_WAIT_MS);

        return () => window.clearTimeout(timer);
    }, [heldId, viewCols, widthMoving]);

    const { pointLater, unpoint, menuOpenChange, menuOpen, pointedId, forgetGone } =
        usePointing(onPoint);

    const pressRef = useRef<{
        target: SelectTarget;
        x: number;
        y: number;
        closedMenu: boolean;
    } | null>(null);

    // A card that leaves the sheet stops being pointed at, and its menu, which unmounts with it,
    // stops counting as open.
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

        // The Prompt canvas moves on its one glide, which also honours reduced motion.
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

    // From one question to the next the Prompt sheet keeps the tallest height it reached, or a
    // shorter sheet would clamp a scroll that has come to rest back by the difference. Set before
    // the browser lays the change out.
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
            // As tall as the rows with a cell of air below, and under Prompt with the prompt's foot
            // below that. `min-height` covers the empty state.
            style={{
                height: dockAware
                    ? `calc(max(${sheetHeight}px, var(--sheet-held, 0px)) + max(var(--board-foot), var(--board-foot-held, 0px)))`
                    : sheetHeight,
            }}
            {...(onSelect && {
                // Pointer capture can retarget the click that ends a press (a pan on touch), so the
                // press decides what it selects. Presses in a portalled menu reach here through
                // React and are not the board's.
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
            // Test rig for the arrival shockwave: on the classic canvas a plain click on the empty
            // sheet ripples from the pointer.
            onClick={(event) => {
                const press = pressRef.current;

                pressRef.current = null;

                // A keyboard click (detail 0) belongs to the select toggle. A press that moved
                // dragged the card, panned the sheet or selected text.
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

            {/* One 2D surface, where the shockwaves would take hundreds of animated DOM cells. */}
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

            {/* The cards on their way stand as outlines in the rows, at the size their cards will
                take. They take no pointer, focus or menu, and the status below announces each batch
                once. */}
            {ghosts.map((ghost) => (
                <ComingOutline
                    key={ghost.mark}
                    ghost={ghost}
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

            {/* Driven by the slots, so that a removed card keeps its DOM node through the leaving
                fade. */}
            {Object.values(slots).map((slot) => {
                const { widget } = slot;
                const isLeaving = !!slot.leaving;
                const isDragged = drag?.id === widget.id;
                const centred =
                    centerSingle && liveCount === 1 && view.width && view.height
                        ? {
                              col: Math.max(0, Math.floor((view.width / CELL - slot.w) / 2)),
                              row: Math.max(0, Math.floor((view.height / CELL - slot.h) / 2)),
                          }
                        : null;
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
                // A note's height follows its content, and so does that of a table that shows every
                // row at one height (it reports no shape), so their grip changes the width alone.
                const widthOnly =
                    isText ||
                    (effectiveKind(widget, cardView ?? undefined) === 'table' &&
                        !shapedAt(rows, widget.id, slot.w));
                const dimmed = !!dimKind && effectiveKind(widget, views[widget.id]) !== dimKind;
                const noted = !isText && !!notes[widget.id];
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
                // A focused card is placed by the stylesheet (centred on the window), so the
                // canvas's coordinates, stack order and drag offset do not apply. Portalled out of
                // the canvas it also leaves the theme scope, so it brings the theme with it.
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
                        data-card-id={widget.id}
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
                        {/* The box has the lift transform (tilt and scale), so that the resize grip
                            moves with the card. A press that does not move clicks, and under Prompt
                            selects the card. Pinned cards can be dragged, since the pin guards
                            against incoming widgets, not the user. */}
                        <div
                            className={styles.cardBox}
                            data-card-box=""
                            // A card that comes in an outline's place takes over from its sketch
                            // (Card's and TableCard's styles). The mark goes once the wipe has run,
                            // so that content that mounts again does not replay it.
                            data-landed={landing[widget.id] === undefined ? undefined : ''}
                            // Read by `cardPress.ts` and the cursors: a press on a read-only or
                            // fading card pans the board.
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
                            {/* The keyboard's way to select the card, and what a screen reader
                                reads its state from. A pointer selects by pressing the card (the
                                board's click). */}
                            {onSelect && !readOnly && !isLeaving && (
                                <button
                                    type="button"
                                    className={styles.selectToggle}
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
                                    // A loaded height is read at the card's width, as an ask is.
                                    loadedCells={size && slot.w === size.w ? size.saved : undefined}
                                    onFit={(report) => fitCard(widget.id, report)}
                                    // A card drawn narrower than its width would answer an ask at
                                    // the drawn width, so the ask is answered when the view widens.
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
                                                  // A press on the control is the reader's change.
                                                  // The answer to an ask follows the grip or Tidy,
                                                  // which keep their Undo.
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

                // The canvas layer is panned with a transform, which makes even `position: fixed`
                // resolve against it, so the focused card goes in the body instead and centres on
                // the window as the dim does.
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
