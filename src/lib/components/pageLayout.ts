import { asRecord } from '../asRecord.ts';

/**
 * One entry per item, with lengths in the board's cells. It imports nothing of the board, since the
 * board's modules import the component client.
 */

type Place = 'new_line' | 'beside' | 'below';

export type LayoutCard = {
    place: Place;
    width: number;
    /** The height its author saw, which keeps the card's place until its content is measured. */
    height?: number;
    plot_ratio?: number;
    bar_pitch?: number;
    rows_shown?: number;
    spare_height?: number;
};

export const isNumber = (value: unknown): value is number =>
    typeof value === 'number' && Number.isFinite(value);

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
