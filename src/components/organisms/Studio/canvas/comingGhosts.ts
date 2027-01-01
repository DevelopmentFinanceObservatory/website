// Relative .ts imports, so the node test runner loads this module as it is.
import type { Widget } from '../../../../lib/chat/widgets.ts';
import type { ComingCard } from '../../../../lib/studio/comingCards.ts';
import { estimatedFlex, estimatedRows } from '../../../../lib/studio/chartFit.ts';
import { keyNumberRows } from '../../../../lib/studio/statFit.ts';
import {
    type Band,
    clamp,
    CONTENT_PAD,
    KEY_NUMBER_START_W,
    keyNumberSpan,
    smallBand,
    SPAN_DEFAULT,
    SPAN_MAX,
    SPAN_MIN,
} from './layout.ts';

export type Coming = ComingCard;
export type ComingType = ComingCard['type'];

// A plan that waits shows its placeholders no taller than this many cells, so the prompt box does
// not cover them.
export const PLANNED_ROWS_MAX = 10;

export const kindOf = (type: ComingType): Widget['kind'] =>
    type === 'stat_card' ? 'key_number' : type === 'table' ? 'table' : 'chart';

// A chart's height is not known before its data arrives, so a placeholder takes the height a fresh
// card of one series starts at.
const oneSeries = (title: string) => ({ title, categories: [], horizontal: false, series: [] });
const chartRows = (title: string, w: number) =>
    clamp(estimatedRows(oneSeries(title), true, w), SPAN_MIN.chart.h, SPAN_MAX.chart.h);

type Announced = Pick<Coming, 'type' | 'title'>;

const ghostRows = ({ type, title }: Announced, w: number): number => {
    if (type === 'stat_card') {
        return title ? keyNumberRows({ title, widthCells: w }) : SPAN_DEFAULT.key_number.h;
    }

    const rows = kindOf(type) === 'chart' ? chartRows(title, w) : SPAN_DEFAULT.table.h;

    return type === null ? Math.min(rows, PLANNED_ROWS_MAX) : rows;
};

export const ghostSpan = (ghost: Announced): { w: number; h: number } => {
    const { w } =
        ghost.type === 'stat_card' ? keyNumberSpan(ghost.title) : SPAN_DEFAULT[kindOf(ghost.type)];

    return { w, h: ghostRows(ghost, w) };
};

const ghostBand = (ghost: Announced, w: number): Band => {
    const rows = ghostRows(ghost, w);

    if (ghost.type === 'stat_card') {
        return smallBand('key_number', rows);
    }

    return ghost.type === null || ghost.type === 'table'
        ? { min: rows, max: rows + CONTENT_PAD, ideal: rows }
        : estimatedFlex(oneSeries(ghost.title), true, w);
};

export const ghostSizing = (ghost: Announced) => {
    const kind = kindOf(ghost.type);

    return {
        start: ghostSpan(ghost).w,
        min: kind === 'key_number' ? KEY_NUMBER_START_W : SPAN_MIN[kind].w,
        max: SPAN_MAX[kind].w,
        bandAt: (w: number) => ghostBand(ghost, w),
    };
};

const KIND_WORDS: Record<Exclude<ComingType, null>, string> = {
    line_chart: 'Line chart',
    bar_chart: 'Bar chart',
    stat_card: 'Key number',
    table: 'Table',
};

export const ghostLabel = (type: ComingType): string =>
    type === null ? 'Planned' : KIND_WORDS[type];

export const DRAWING = ' · drawing';

const LATE_MS = [0, 60, 110, 150];

export const lateMs = (order: number): number => LATE_MS[Math.min(order, LATE_MS.length - 1)] ?? 0;

export const titledGhosts = (ghosts: readonly Pick<Coming, 'id' | 'type'>[]): Set<string> => {
    const count = new Map<string, number>();

    for (const ghost of ghosts) {
        const label = ghostLabel(ghost.type);

        count.set(label, (count.get(label) ?? 0) + 1);
    }

    return new Set(
        ghosts
            .filter((ghost) => (count.get(ghostLabel(ghost.type)) ?? 0) > 1)
            .map((ghost) => ghost.id),
    );
};

export const placeholderOf = (widget: Widget): string | null =>
    'placeholderId' in widget && typeof widget.placeholderId === 'string'
        ? widget.placeholderId
        : null;

const NOUNS: Record<Exclude<ComingType, null>, [string, string]> = {
    line_chart: ['chart', 'charts'],
    bar_chart: ['chart', 'charts'],
    stat_card: ['key number', 'key numbers'],
    table: ['table', 'tables'],
};

export const comingNotice = (batch: readonly Pick<Coming, 'type'>[]): string => {
    const count = batch.length;
    const kinds = new Set(batch.map((ghost) => (ghost.type ? NOUNS[ghost.type][1] : null)));

    if (batch.every((ghost) => ghost.type === null)) {
        return `${count} ${count === 1 ? 'card' : 'cards'} planned`;
    }

    const [only] = [...kinds];
    const noun =
        kinds.size === 1 && only
            ? count === 1
                ? batch[0]?.type
                    ? NOUNS[batch[0].type][0]
                    : 'card'
                : only
            : count === 1
              ? 'card'
              : 'cards';

    return `${count} ${noun} on the way`;
};
