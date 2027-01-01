import { asRecord } from '../asRecord.ts';
import { isNumber, type LayoutCard } from './pageLayout.ts';
import type { CardLayout, ReaderMarks } from '../chat/history.ts';
import type { Widget } from '../chat/widgets.ts';
import {
    clamp,
    GAP,
    isSmallKind,
    SPAN_DEFAULT,
} from '../../components/organisms/Studio/canvas/layout.ts';
import {
    rectsOf,
    rowsFromOrder,
    rowsFromRects,
} from '../../components/organisms/Studio/canvas/rows.ts';

/** No server or path-alias dependency, so `node --test` imports it. */

const WIDTH = [1, 100] as const;
const HEIGHT = [1, 20_000] as const;
const SPARE = [0, 20_000] as const;
const SHAPE = [0.5, 6] as const;
const ROWS = [1, 2000] as const;

const whole = (value: number, [min, max]: readonly [number, number]): number =>
    clamp(Math.round(value), min, max);

const orderOf = (order: readonly unknown[]): string[][][] =>
    order.map((row) =>
        [row]
            .flat()
            .map((cell: unknown) =>
                [cell].flat().filter((id): id is string => typeof id === 'string'),
            ),
    );

/**
 * A card the save's rows lack follows on a line of its own. A row wider than the author's canvas
 * wrapped there, so a cell at the board's left edge starts a line.
 */
export const pageLayoutOf = (
    cards: readonly { id: string; kind: Widget['kind'] }[],
    canvas: Record<string, unknown>,
): { id: string; card: LayoutCard }[] => {
    const kindOf = new Map(cards.map(({ id, kind }) => [id, kind]));
    const saved = asRecord(canvas.layout) ?? {};
    const rects: CardLayout = Object.fromEntries(
        cards.flatMap(({ id }) => {
            const { col, row, w, h } = asRecord(saved[id]) ?? {};

            return isNumber(col) && isNumber(row) && isNumber(w) && isNumber(h)
                ? [[id, { col, row, w, h }]]
                : [];
        }),
    );
    const sizeOf = (id: string) => rects[id] ?? SPAN_DEFAULT[kindOf.get(id)!];
    const ids = [...kindOf.keys()];
    const { rows } = Array.isArray(canvas.order)
        ? rowsFromOrder(
              ids,
              orderOf(canvas.order),
              Object.fromEntries(ids.map((id) => [id, sizeOf(id)])),
          )
        : rowsFromRects(
              cards.map(({ id, kind }) => ({ id, small: isSmallKind(kind) })),
              rects,
          );
    const placed = new Set(rows.flat(2));
    const all = [...rows, ...ids.filter((id) => !placed.has(id)).map((id) => [[id]])];

    return all.flatMap((row) =>
        row.flatMap((cell, column) =>
            cell.map((id, depth) => {
                const { w, h } = sizeOf(id);
                const own = (key: string): number | null => {
                    const value = asRecord(canvas[key])?.[id];

                    return isNumber(value) ? value : null;
                };
                const ratio = own('ratios');
                const pitch = own('pitches');
                const shown = own('shownRows');
                const spare = own('pads');

                return {
                    id,
                    card: {
                        place:
                            depth > 0
                                ? 'below'
                                : column > 0 && rects[id]?.col !== 0
                                  ? 'beside'
                                  : 'new_line',
                        width: whole(w, WIDTH),
                        height: whole(h, HEIGHT),
                        ...(ratio === null ? {} : { plot_ratio: clamp(ratio, ...SHAPE) }),
                        ...(pitch === null ? {} : { bar_pitch: clamp(pitch, ...SHAPE) }),
                        ...(shown === null ? {} : { rows_shown: whole(shown, ROWS) }),
                        ...(spare === null ? {} : { spare_height: whole(spare, SPARE) }),
                    } satisfies LayoutCard,
                };
            }),
        ),
    );
};

export type PageBoard = {
    initialLayout: CardLayout;
    initialOrder: string[][][];
    initialPads: Record<string, number>;
    initialMine: ReaderMarks;
    /** The cards whose height only keeps their place: all but those with a height and spare
     *  cells. */
    fromContent: string[];
    ratios: Record<string, number>;
    pitches: Record<string, number>;
    shownRows: Record<string, number>;
    cols: number;
    rows: number;
};

export const boardOf = (
    layout: readonly LayoutCard[],
    cards: readonly { id: string; kind: Widget['kind'] }[],
): PageBoard => {
    const idOf = (index: number) => cards[index].id;
    const order: string[][][] = [];

    layout.forEach(({ place }, index) => {
        const line = order.at(-1);

        if (!line || place === 'new_line') order.push([[idOf(index)]]);
        else if (place === 'beside') line.push([idOf(index)]);
        else line.at(-1)!.push(idOf(index));
    });

    const by = <Value>(
        read: (card: LayoutCard, index: number) => Value | undefined,
    ): Record<string, Value> =>
        Object.fromEntries(
            layout.flatMap((card, index) => {
                const value = read(card, index);

                return value === undefined ? [] : [[idOf(index), value]];
            }),
        );
    const sizes = by(({ width: w, height }, index) => ({
        w,
        h: height ?? SPAN_DEFAULT[cards[index].kind].h,
    }));
    const unwrapped = layout.reduce((sum, { width }) => sum + width + GAP, 0);
    const { rects, height } = rectsOf(rowsFromOrder(Object.keys(sizes), order, sizes), unwrapped);

    return {
        initialLayout: rects,
        initialOrder: order,
        initialPads: by(({ spare_height: spare }) => spare),
        initialMine: by(() => 'moved' as const),
        fromContent: layout.flatMap(({ height, spare_height: spare }, index) =>
            height && spare ? [] : [idOf(index)],
        ),
        ratios: by(({ plot_ratio: ratio }) => ratio),
        pitches: by(({ bar_pitch: pitch }) => pitch),
        shownRows: by(({ rows_shown: rows }) => rows),
        cols: Math.max(...Object.values(rects).map(({ col, w }) => col + w)),
        rows: height,
    };
};
