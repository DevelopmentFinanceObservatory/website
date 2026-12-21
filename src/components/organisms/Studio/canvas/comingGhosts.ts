// Relative .ts imports, so the node test runner loads this module as it is.
import type { Widget } from '../../../../lib/chat/widgets.ts';
import type { ComingCard } from '../../../../lib/studio/comingCards.ts';
import { estimatedRows } from '../../../../lib/studio/chartFit.ts';
import { keyNumberRows } from '../../../../lib/studio/statFit.ts';
import { arrivalWidths, clamp, keyNumberSpan, SPAN_DEFAULT, SPAN_MAX, SPAN_MIN } from './layout.ts';

/**
 * The placeholders of the cards a running turn has announced: the footprint
 * each holds for its card, its label, and the notice a batch of them reads
 * as. A landed card names its placeholder (`placeholderId`).
 */

/** A card the answer announced (comingCards.ts). A `type` names the kind on
 *  its way, and null means a waiting plan names the card without its kind. */
export type Coming = ComingCard;
export type ComingType = ComingCard['type'];

// A plan that waits shows its placeholders no taller than this many cells, so
// the prompt box does not cover them.
export const PLANNED_ROWS_MAX = 10;

/** The widget kind whose footprint a placeholder of `type` holds. */
export const kindOf = (type: ComingType): Widget['kind'] =>
    type === 'stat_card' ? 'key_number' : type === 'table' ? 'table' : 'chart';

// A chart's height is not known before its data arrives. A placeholder takes
// the height a fresh card of one series spawns at (spawnSpan's estimate), so a
// line chart lands close to its placeholder.
const chartRows = (w: number) =>
    clamp(
        estimatedRows({ categories: [], horizontal: false, series: [] }, true, w),
        SPAN_MIN.chart.h,
        SPAN_MAX.chart.h,
    );

type Announced = Pick<Coming, 'type' | 'title'>;

// The rows a placeholder holds at `w` cells.
const ghostRows = ({ type, title }: Announced, w: number): number => {
    if (type === 'stat_card') {
        return keyNumberRows({ title, widthCells: w });
    }

    const rows = kindOf(type) === 'chart' ? chartRows(w) : SPAN_DEFAULT.table.h;

    return type === null ? Math.min(rows, PLANNED_ROWS_MAX) : rows;
};

/** The footprint, in cells, of a placeholder. A key number holds the size a
 *  card of its announced title starts at (statFit.ts states what else moves
 *  it). */
export const ghostSpan = (ghost: Announced): { w: number; h: number } => {
    const { w } =
        ghost.type === 'stat_card' ? keyNumberSpan(ghost.title) : SPAN_DEFAULT[kindOf(ghost.type)];

    return { w, h: ghostRows(ghost, w) };
};

/** The widths a placeholder may take as it arrives, and its height at each. */
export const ghostSizing = (ghost: Announced) => ({
    ...arrivalWidths(kindOf(ghost.type), ghostSpan(ghost).w),
    heightAt: (w: number) => ghostRows(ghost, w),
});

// The kind's name as the session panel shows it.
const KIND_WORDS: Record<Exclude<ComingType, null>, string> = {
    line_chart: 'Line chart',
    bar_chart: 'Bar chart',
    stat_card: 'Key number',
    table: 'Table',
};

/** A placeholder's label, such as `Line chart · drawing`, or `Planned` for a
 *  card whose kind a waiting plan has not named. */
export const ghostLabel = (type: ComingType): string =>
    type === null ? 'Planned' : `${KIND_WORDS[type]} · drawing`;

/** The placeholders whose label another in the same list shares, which show
 *  their titles to be told apart. */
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

/** The placeholder id a landed card names, when it names one. */
export const placeholderOf = (widget: Widget): string | null =>
    'placeholderId' in widget && typeof widget.placeholderId === 'string'
        ? widget.placeholderId
        : null;

// The noun a batch of announced cards goes by.
const NOUNS: Record<Exclude<ComingType, null>, [string, string]> = {
    line_chart: ['chart', 'charts'],
    bar_chart: ['chart', 'charts'],
    stat_card: ['key number', 'key numbers'],
    table: ['table', 'tables'],
};

/** What assistive technology hears once for a batch of placeholders, such as
 *  `2 charts on the way`. A batch of unnamed kinds from a waiting plan reads
 *  `2 cards planned`. */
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
