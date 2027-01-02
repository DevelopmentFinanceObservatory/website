'use client';

import classNames from 'classnames';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import cardStyles from './Card.module.scss';
import styles from './TableCard.module.scss';
import CardChrome from './CardChrome';
import CardHead from './CardHead';
import type { CardExtras, FitReport } from './types';
import { cardEdges, contentFit, type Fit, useFittedRows, useFontsReady } from './useFittedRows';
import { CONTENT_PAD } from '../layout';

import Icon from '@/components/atoms/Icon/Icon';
import type { TableWidget } from '@/lib/chat/widgets';
import {
    rowPx,
    rowsShown,
    SHOW_ALL_PX,
    showControl,
    shownFit,
    TABLE_ROWS_FLOOR,
    tableDisplay,
} from '@/lib/studio/tableFit';
import { repeatedNames, sortOrder, type TableSort } from '@/lib/studio/tableView';

// The px an element takes in the card's column: its used height (fractional,
// where offsetHeight rounds and getBoundingClientRect takes in the lift
// transform) and its vertical margins.
const blockHeight = (element: Element | null): number => {
    if (!element) {
        return 0;
    }

    const cs = getComputedStyle(element);

    return (
        (parseFloat(cs.height) || 0) +
        (parseFloat(cs.marginTop) || 0) +
        (parseFloat(cs.marginBottom) || 0)
    );
};

// A data table: sticky checkered header, numbers right-aligned in tabular
// figures. Shared text sits in a caption above, each header sorts its
// column, and a name repeated down a run of rows shows once.
//
// The card shows the first `shown` body rows (tableFit's rowsShown), and a
// control under them shows every row or goes back to fewer (showControl).
// The count is the card's shape, as a ranking's row pitch is. A height
// asked of the card (`ask`, in cells) becomes the most rows that fit it,
// reported through `onShown` with a settled fit that echoes the ask
// (shownFit). Without `onShown` (a read-only sheet) the count lives in the
// card and starts at `shown`. The card's height is its rows' need plus a
// spare in whole cells. The spare is what an answered ask leaves under the
// last row, or the cells the loaded height (`loadedCells`) holds over the
// need at the first measurement with fonts ready, up to CONTENT_PAD. A new
// width or a press on the control sets it to 0. A table with no more rows
// than TABLE_ROWS_FLOOR has one height, and may carry CONTENT_PAD rows at
// its foot.
//
// The card measures its blocks and asks the sheet for that many cells
// through `onFit` (lib/studio/tableFit estimates it at spawn). Nothing
// scrolls up and down inside it. A table wider than the card scrolls
// sideways with its first column held in place and a fade on the right edge
// while more columns lie beyond it.
const TableCard = ({
    widget,
    widthCells,
    loadedCells,
    onFit,
    shown,
    onShown,
    ask,
    ...extras
}: {
    widget: TableWidget;
    widthCells: number;
    // The height the card holds from a save, absent on a card that has
    // fitted (a change of view mounts the table with none).
    loadedCells?: number;
    onFit: (report: FitReport) => void;
    shown?: number;
    // `by` names who set the count: a reader's press on the control, or the
    // card's answer to an ask.
    onShown?: (rows: number, by: 'press' | 'ask') => void;
    ask?: number;
} & CardExtras) => {
    const { view } = useMemo(() => tableDisplay(widget), [widget]);
    const total = view.rows.length;
    const [sort, setSort] = useState<TableSort | null>(null);
    // The count picked here, which follows `shown` when that changes (a
    // save, an undo).
    const [picked, setPicked] = useState(shown);
    const [lastShown, setLastShown] = useState(shown);
    // The count "Show all" was pressed at, which "Show fewer" goes back to.
    const [fewer, setFewer] = useState<number | null>(null);
    // The last count the card sent through `onShown`. A `shown` that differs
    // from it comes from outside the card (an undo, a load), and clears the
    // count "Show fewer" goes back to.
    const [sent, setSent] = useState<number | null>(null);

    if (shown !== lastShown) {
        setLastShown(shown);
        setPicked(shown);

        if (shown === sent) {
            setSent(null);
        } else {
            setFewer(null);
        }
    }
    const count = rowsShown(total, picked);
    const control = showControl(total, count, fewer);
    const order = useMemo(() => sortOrder(view.rows, view.numeric, sort), [view, sort]);
    const visible = useMemo(() => order.slice(0, count), [order, count]);
    // Over every row: a row's repeat depends only on the one above it.
    const repeated = useMemo(() => repeatedNames(view, order), [view, order]);

    const pick = useCallback(
        (rows: number, by: 'press' | 'ask') => {
            setPicked(rows);

            if (onShown) {
                setSent(rows);
                onShown(rows, by);
            }
        },
        [onShown],
    );

    // The cells the card carries under its last row (shownFit). It is the
    // fit's own output, so it stays out of the measuring token.
    const spareRef = useRef(0);
    // The height the card loaded with, which sets the spare once, at the
    // first measurement with fonts ready. Null once that has happened, or
    // once an ask, a press or a new width has set the spare first.
    const loadedRef = useRef<number | null>(loadedCells ?? null);

    // The width of the last measurement. A new width sets the spare to 0.
    const measuredWidthRef = useRef<number | null>(null);

    const cardRef = useRef<HTMLElement>(null);
    const captionRef = useRef<HTMLParagraphElement>(null);
    const frameRef = useRef<HTMLDivElement>(null);
    const wrapRef = useRef<HTMLDivElement>(null);
    const tableRef = useRef<HTMLTableElement>(null);
    const moreRef = useRef<HTMLButtonElement>(null);
    const fontsReady = useFontsReady();

    // The table's own height in place of its wrap's, which is the slot's
    // leftover. Every other block keeps its own height whatever the card's.
    const measure = useCallback(
        (card: HTMLElement, cell: number): Fit | null => {
            const frame = frameRef.current;
            const wrap = wrapRef.current;
            const table = tableRef.current;

            if (!frame || !wrap || !table) {
                return null;
            }

            const cs = getComputedStyle(card);
            const edges = cardEdges(cs, 'vertical');
            let px =
                edges.padding +
                edges.border +
                (parseFloat(cs.rowGap) || 0) * (card.children.length - 1);

            for (const child of card.children) {
                if (child !== frame) {
                    // The caption and "Show all" pull into their gaps by negative
                    // margins. The foot's auto margin is spare space and is left out.
                    px +=
                        child === captionRef.current || child === moreRef.current
                            ? blockHeight(child)
                            : parseFloat(getComputedStyle(child).height) || 0;
                }
            }

            // A sideways scrollbar takes its own height under the table.
            const scrollbar =
                wrap.scrollWidth > wrap.clientWidth ? wrap.offsetHeight - wrap.clientHeight : 0;

            px += table.offsetHeight + scrollbar;

            // A fifth of a cell of slack absorbs fluid rounding (see TextCard).
            const cells = (at: number) => Math.max(1, Math.ceil(at / cell - 0.2));

            if (total <= TABLE_ROWS_FLOOR) {
                const rows = cells(px);

                return contentFit(rows, rows + CONTENT_PAD);
            }

            // The height at another count. A shown row has its own height and a
            // hidden one is priced from its labels (rowPx), in the root's
            // scale, since a phone's cell shrinks on its own. The control's
            // block comes and goes with showControl. An absent control is taken
            // at its design size.
            const scale =
                (parseFloat(getComputedStyle(document.documentElement).fontSize) || 16) / 16;
            const more = moreRef.current;
            const controlPx = more
                ? (parseFloat(cs.rowGap) || 0) + blockHeight(more)
                : SHOW_ALL_PX * scale;
            const body = Array.from(table.tBodies[0]?.rows ?? []);
            const hidden = order.slice(count).map((rowIndex, at) =>
                rowPx(view.rows[rowIndex]!, {
                    namesColumn: view.namesColumn,
                    frameWidth: frame.clientWidth,
                    scale,
                    repeated: repeated[count + at],
                }),
            );
            const sum = (heights: number[]) => heights.reduce((total, one) => total + one, 0);
            const rowsPx = (rows: number) =>
                rows >= count
                    ? sum(hidden.slice(0, rows - count))
                    : -sum(
                          body
                              .slice(rows)
                              .map(
                                  (row) =>
                                      parseFloat(getComputedStyle(row).height) || row.offsetHeight,
                              ),
                      );
            const heightAt = (rows: number) =>
                cells(
                    px +
                        rowsPx(rows) +
                        (Number(showControl(total, rows, fewer) !== null) - Number(!!more)) *
                            controlPx,
                );

            if (measuredWidthRef.current != null && measuredWidthRef.current !== widthCells) {
                spareRef.current = 0;
                loadedRef.current = null;
            }

            measuredWidthRef.current = widthCells;

            const fit = shownFit(
                { floor: Math.min(TABLE_ROWS_FLOOR, total), total, heightAt, pad: CONTENT_PAD },
                count,
                { ask, held: loadedRef.current ?? undefined, spare: spareRef.current },
            );

            // Until the fonts are ready the loaded height is held and the
            // spare is not set, since the fallback face measures differently.
            if (ask !== undefined || fontsReady) {
                spareRef.current = fit.spare;
                loadedRef.current = null;
            }

            if (fit.shown !== count) {
                setFewer(null);
                pick(fit.shown, 'ask');
            }

            return { rows: fit.rows, settled: true, shaped: true, flex: fit.flex, asked: ask };
        },
        [total, count, fewer, ask, widthCells, fontsReady, pick, view, order, repeated],
    );

    // One value per set of measuring inputs. Sorting changes which rows show
    // and which names repeat, and rows differ in height, so the order is one.
    // So are the count, the control and the ask: a new count measures again
    // and a new ask is answered. A view switch remounts the card (see
    // CardBody).
    const token = useMemo(
        () => ({
            widget,
            widthCells,
            count,
            order,
            control: control?.label,
            ask,
            title: extras.title,
            note: extras.note,
            staleLine: extras.staleLine,
            fontsReady,
        }),
        [
            widget,
            widthCells,
            count,
            order,
            control?.label,
            ask,
            extras.title,
            extras.note,
            extras.staleLine,
            fontsReady,
        ],
    );

    useFittedRows({ cardRef, widthCells, token, measure, onFit });

    // The header strip is ONE checkered weave across all sticky cells: each
    // th shifts its tile origin left by its own offset, so the seams line
    // up. Measured after layout and on every resize of the card. Sorting
    // reorders rows only, so the column offsets hold.
    const headRef = useRef<HTMLTableRowElement>(null);

    useEffect(() => {
        const row = headRef.current;

        if (!row) {
            return;
        }

        const align = () => {
            for (const cell of Array.from(row.cells)) {
                cell.style.backgroundPosition = `${-cell.offsetLeft}px 0`;
            }
        };
        const observer = new ResizeObserver(align);

        align();
        observer.observe(row);

        return () => observer.disconnect();
    }, [view]);

    // Whether more columns lie to the right of what the wrap shows, and the
    // height of its sideways scrollbar, which the fade stops above.
    const [fade, setFade] = useState<{ right: boolean; scrollbar: number }>({
        right: false,
        scrollbar: 0,
    });

    useEffect(() => {
        const wrap = wrapRef.current;
        const table = tableRef.current;

        if (!wrap || !table) {
            return;
        }

        const update = () => {
            const right = wrap.scrollLeft + wrap.clientWidth < wrap.scrollWidth - 1;
            const scrollbar = wrap.offsetHeight - wrap.clientHeight;

            setFade((current) =>
                current.right === right && current.scrollbar === scrollbar
                    ? current
                    : { right, scrollbar },
            );
        };
        const observer = new ResizeObserver(update);

        update();
        observer.observe(wrap);
        observer.observe(table);
        wrap.addEventListener('scroll', update, { passive: true });

        return () => {
            observer.disconnect();
            wrap.removeEventListener('scroll', update);
        };
    }, []);

    // A first press sorts up, a second down.
    const sortBy = (column: number) =>
        setSort((current) => ({
            column,
            direction:
                current?.column === column && current.direction === 'ascending'
                    ? 'descending'
                    : 'ascending',
        }));

    return (
        <article ref={cardRef} className={cardStyles.card}>
            <CardHead {...extras} />
            {view.caption && (
                <p ref={captionRef} className={styles.caption}>
                    {view.caption.lead && <b>{view.caption.lead}</b>}
                    {view.caption.lead && view.caption.details.length > 0 && <br />}
                    {view.caption.details.join(' · ')}
                </p>
            )}
            <div
                ref={frameRef}
                className={classNames(styles.tableFrame, fade.right && styles.fadeRight)}
                style={{ '--scrollbar': `${fade.scrollbar}px` } as React.CSSProperties}
            >
                {/* data-selectable: a mouse press here selects the table's text (cardPress.ts). */}
                <div ref={wrapRef} className={styles.tableWrap} data-selectable="">
                    <table ref={tableRef} className={styles.table}>
                        <thead>
                            <tr ref={headRef}>
                                {view.columns.map((column, index) => {
                                    const direction =
                                        sort?.column === index ? sort.direction : undefined;

                                    return (
                                        <th
                                            key={index}
                                            aria-sort={direction}
                                            className={
                                                index === view.namesColumn
                                                    ? styles.names
                                                    : undefined
                                            }
                                        >
                                            <button
                                                type="button"
                                                className={styles.sort}
                                                // A chart shown as a table
                                                // leaves its names' header
                                                // blank. The aria-label names
                                                // the column.
                                                aria-label={
                                                    column
                                                        ? undefined
                                                        : index === view.namesColumn
                                                          ? 'Series'
                                                          : 'Category'
                                                }
                                                onClick={() => sortBy(index)}
                                            >
                                                <span>{column}</span>
                                                <span className={styles.arrow} aria-hidden>
                                                    {direction === 'descending' ? '↓' : '↑'}
                                                </span>
                                            </button>
                                        </th>
                                    );
                                })}
                            </tr>
                        </thead>
                        <tbody>
                            {visible.map((rowIndex, at) => (
                                <tr key={rowIndex}>
                                    {view.rows[rowIndex]!.map((cell, cellIndex) => (
                                        <td
                                            key={cellIndex}
                                            // The label may be a short
                                            // form, so the title holds the
                                            // whole one.
                                            title={
                                                cell.full ??
                                                (cellIndex === 0 ? cell.text : undefined)
                                            }
                                        >
                                            {/* A name repeating the row above is hidden from
                                                the eye only, so each row still reads whole. */}
                                            {cellIndex === 0 ? (
                                                <span
                                                    className={
                                                        repeated[at] ? styles.repeat : styles.label
                                                    }
                                                >
                                                    {cell.text}
                                                </span>
                                            ) : cellIndex === view.namesColumn ? (
                                                <span className={styles.label}>{cell.text}</span>
                                            ) : (
                                                cell.text
                                            )}
                                        </td>
                                    ))}
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            </div>
            {control && (
                <button
                    ref={moreRef}
                    type="button"
                    className={styles.more}
                    aria-expanded={control.label === 'fewer'}
                    data-no-export=""
                    onClick={() => {
                        spareRef.current = 0;
                        loadedRef.current = null;
                        setFewer(control.label === 'all' ? count : null);
                        pick(control.to, 'press');
                    }}
                >
                    {control.label === 'fewer' ? 'Show fewer' : `Show all ${total} rows`}
                    <Icon
                        name="chevron-down"
                        className={classNames(
                            styles.moreChevron,
                            control.label === 'fewer' && styles.moreOpen,
                        )}
                    />
                </button>
            )}
            <CardChrome
                source={widget.source}
                info={widget.info}
                onInfo={extras.onInfo}
                note={extras.note}
                staleLine={extras.staleLine}
            />
        </article>
    );
};

export default TableCard;
