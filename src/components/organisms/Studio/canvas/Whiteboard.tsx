'use client';

import classNames from 'classnames';
import { type MutableRefObject, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

import BeaconLayer from './BeaconLayer';
import { scrollerOf } from './board';
import { computeBeacons } from './beacons';
import CardBody from './cards/CardBody';
import type { CardExtras } from './cards/types';
import {
    type CardView,
    effectiveKind,
    FILTER_KIND,
    GAP,
    isSparkline,
    resolveCardView,
    widgetTitle,
} from './layout';
import ReadableImage, { type ReadableImageRequest } from './ReadableImage';
import { moveTo, rectsOf, step } from './rows';
import { useArrivals } from './useArrivals';
import { useBoardView } from './useBoardView';
import { useCardDrag } from './useCardDrag';
import { useCardResize } from './useCardResize';
import { useFilterFly } from './useFilterFly';
import { usePan } from './usePan';
import { useShockwave } from './useShockwave';
import { type BoardChange, type SavedBoard, useSlots } from './useSlots';
import styles from './Whiteboard.module.scss';

import type { CardShapes } from '../hooks/useCanvasDocument';

import GridPattern, { GRID_CELL } from '@/components/atoms/GridPattern/GridPattern';
import { useGridCell } from '@/hooks/useGridCell';
import { useIsPhone } from '@/hooks/useMediaQuery';
import { usePrefersReducedMotion } from '@/hooks/usePrefersReducedMotion';
import type { CardLayout } from '@/lib/chat/history';
import type { Widget } from '@/lib/chat/widgets';
import { cardRefOf } from '@/lib/studio/cardDownload';
import { cardImageName, cardNode, downloadCardImage } from '@/lib/studio/cardImage';
import { cardUnitOffer } from '@/lib/studio/cardUnit';
import { cardLiveOf, type LiveCanvas } from '@/lib/studio/liveCards';
import { type ThemeDerived, themeVars } from '@/lib/studio/theme';
import type { UnitChoice } from '@/lib/studio/wire';

// The board's own actions, for the workspace toolbar and the chat.
export type BoardActions = {
    tidy: () => BoardChange;
    undo: () => BoardChange;
    gather: (ids: string[]) => BoardChange;
    canGather: (ids: string[]) => boolean;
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
}: WhiteboardProps) => {
    // Fluid cell: GRID_CELL scaled by the live root font-size. All cell↔px
    // math uses it; `f` scales the raw-px interaction constants (scroll
    // zones, beacon spacing, chart fonts) by the same factor.
    const CELL = useGridCell();
    const f = CELL / GRID_CELL;
    const boardRef = useRef<HTMLDivElement>(null);
    // On a phone the panel covers the sheet anyway, so the card stays put.
    const isPhone = useIsPhone();
    const { view, origin, viewCols } = useBoardView(boardRef, CELL);
    const { slots, rows, height, canUndo, fitCard, update, endUndo, raise, actions } = useSlots({
        widgets,
        views,
        notes,
        turns,
        initialLayout,
        initialOrder,
        initialPads,
        viewCols,
        onLayoutChange,
        replacedIds,
        shapes: { ratios, pitches: pitches ?? {}, shownRows: shownRows ?? {} },
        onShapesRestore,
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
    });
    const pan = usePan(boardRef);
    const { canvasRef: fxCanvasRef, spawnWave } = useShockwave({
        boardRef,
        CELL,
        f,
        origin,
        view,
        theme,
        enabled: !centerSingle,
    });

    const { drag, grab, held } = dragging;
    // While a card is held, the board shows the rows as the drop would leave
    // them. The others part around the previewed place, and the marker sits
    // in it.
    const dragId = drag?.id;
    const dropTarget = drag?.target;
    const preview = useMemo(
        () =>
            dragId && dropTarget && viewCols
                ? rectsOf(moveTo(rows, dragId, dropTarget), viewCols)
                : null,
        [rows, dragId, dropTarget, viewCols],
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
    const reduceMotion = usePrefersReducedMotion();
    // The card a menu move stepped, and the rows before the step. The card
    // is scrolled into view once the rows have changed.
    const followRef = useRef<{ id: string; from: typeof rows } | null>(null);
    const moveCard = (id: string, dir: -1 | 1) => {
        followRef.current = { id, from: rows };
        update((prev) => step(prev, id, dir));
    };
    const { stopGlide } = pan;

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
        const visible = scroller.clientHeight - view.overhang;
        const from = scroller.scrollTop;
        // The least scroll that shows the whole card, with a cell of air. A
        // card taller than the view shows its top.
        const to =
            top - CELL < from || bottom - top + 2 * CELL > visible
                ? top - CELL
                : bottom + CELL > from + visible
                  ? bottom + CELL - visible
                  : from;

        if (to !== from) {
            stopGlide();
            scroller.scrollTo({ top: Math.max(0, to), behavior: reduceMotion ? 'auto' : 'smooth' });
        }
    }, [rows, slots, origin.y, CELL, view.overhang, reduceMotion, stopGlide]);

    const resizing = useCardResize({
        boardRef,
        CELL,
        f,
        rows,
        cols: viewCols,
        update,
        height,
    });

    useArrivals({
        boardRef,
        slots,
        origin,
        CELL,
        spawnWave,
        busy: () => dragging.isDragging() || pan.isPanning(),
    });

    useFilterFly({ boardRef, filter, slots, views, origin, view, CELL, stopGlide: pan.stopGlide });

    const flyTo = (cy: number) => pan.flyTo(cy, view.height);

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

    return (
        <div
            ref={boardRef}
            className={classNames(styles.board, pan.panning && styles.boardPanning)}
            // As wide as the view, and as tall as the rows with a cell of air
            // below. min-height covers the empty state.
            style={{
                height:
                    origin.y +
                    (Math.max(height, preview?.height ?? 0, resizing.floor ?? 0) + GAP) * CELL,
            }}
            onPointerDown={pan.startPan}
            onPointerMove={pan.movePan}
            onPointerUp={pan.endPan}
            onPointerCancel={pan.endPan}
            // Test rig for the arrival shockwave: a plain click on the empty
            // sheet (no pan, no card, no interactive target) ripples from
            // wherever you clicked.
            onClick={(event) => {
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

                const rect = event.currentTarget.getBoundingClientRect();

                spawnWave(
                    (event.clientX - rect.left - origin.x) / CELL,
                    (event.clientY - rect.top - origin.y) / CELL,
                );
            }}
        >
            <BeaconLayer beacons={beacons} onFly={flyTo} />

            <div
                className={styles.gridLayer}
                style={{ top: origin.y - CELL, left: origin.x - CELL }}
            >
                <GridPattern variant="light" cell={CELL} />
            </div>

            {/* The effects canvas — shockwaves draw here procedurally (one
                2D surface instead of hundreds of animated DOM cells). */}
            <div className={styles.fxLayer}>
                <canvas
                    ref={fxCanvasRef}
                    className={styles.fxCanvas}
                    style={{ width: view.width, height: view.height }}
                    aria-hidden="true"
                />
            </div>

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
                        size?.shaped !== true);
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
                };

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
                        data-dragging={isDragged ? '' : undefined}
                        data-dimmed={dimmed ? '' : undefined}
                        style={
                            {
                                ...place,
                                width: slot.w * CELL,
                                height: slot.h * CELL,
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
                            (cardPress.ts). A press that does not move clicks.
                            Only a fading card cannot be dragged. Pinned ones
                            still can, since the pin guards against INCOMING
                            widgets, not the user. */}
                        <div
                            className={styles.cardBox}
                            data-card-box=""
                            // Read by cardPress.ts and the cursors: a read-only
                            // card or a fading one is not draggable, so a press
                            // on it pans the board.
                            data-draggable={!isLeaving && !readOnly ? '' : undefined}
                            {...(!isLeaving &&
                                !readOnly && {
                                    onPointerDown: dragging.startDrag(widget.id),
                                    onMouseDown: dragging.holdSelection,
                                    onPointerMove: dragging.moveDrag,
                                    onPointerUp: dragging.endDrag(true),
                                    onPointerCancel: dragging.endDrag(false),
                                })}
                        >
                            {!isLeaving && (!readOnly || resizable) && (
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
                                              if (by === 'press') endUndo();
                                              onShownRowsChange(widget.id, count);
                                          }
                                        : undefined
                                }
                                extras={extras}
                            />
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
