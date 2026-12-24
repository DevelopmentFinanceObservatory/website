import { asRecord } from '../asRecord.ts';

/**
 * How a component page keeps the layout of a canvas: one entry per item, in item order
 * (`ComponentLayoutCardRequest` and `ComponentLayoutCard` in dfo-apis' contract/v2/openapi.yaml).
 * Lengths are in the board's cells. ./pageBoard.ts turns a board into one and back.
 *
 * It imports nothing of the board, since the board's own modules import the component client.
 */

/** Where a card stands after the one before it: on a new line, to the right of it and its stack,
 *  or under it in the same stack. */
type Place = 'new_line' | 'beside' | 'below';

export type LayoutCard = {
    place: Place;
    width: number;
    /** The height its author saw, which holds the card's place until its content is measured. */
    height?: number;
    plot_ratio?: number;
    bar_pitch?: number;
    rows_shown?: number;
    spare_height?: number;
};

export const isNumber = (value: unknown): value is number =>
    typeof value === 'number' && Number.isFinite(value);

/** The layout a page is served with, or null for none and for one that does not give each of its
 *  `count` items a width. A place the site does not know starts a line. */
export const readPageLayout = (value: unknown, count: number): LayoutCard[] | null => {
    if (!Array.isArray(value) || value.length !== count || count === 0) return null;

    const cards = value.flatMap((entry): LayoutCard[] => {
        const fields = asRecord(entry) ?? {};
        const size = (key: string): number | null => {
            const given = fields[key];

            return isNumber(given) && given > 0 ? given : null;
        };
        const width = size('width');

        if (width === null) return [];

        return [
            {
                place:
                    (['beside', 'below'] as const).find((at) => at === fields.place) ?? 'new_line',
                width,
                ...Object.fromEntries(
                    ['height', 'plot_ratio', 'bar_pitch', 'rows_shown', 'spare_height'].flatMap(
                        (key) => {
                            const given = size(key);

                            return given === null ? [] : [[key, given]];
                        },
                    ),
                ),
            },
        ];
    });

    return cards.length === count ? cards : null;
};
