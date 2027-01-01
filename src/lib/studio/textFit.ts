/** How wide a string runs and how many lines it wraps to in Outfit, before anything is laid out. */

import { OUTFIT_ADVANCES, OUTFIT_CHARS } from './outfitAdvances.ts';

type Weight = keyof typeof OUTFIT_ADVANCES;

const advanceTables = new Map<Weight, Map<string, number>>();

const advancesOf = (weight: Weight): Map<string, number> => {
    let table = advanceTables.get(weight);

    if (!table) {
        const advances = OUTFIT_ADVANCES[weight];
        const chars = [...OUTFIT_CHARS];
        const widest = Math.max(...advances);
        // Table figures are tabular: every digit takes the widest digit's room.
        const digit = Math.max(...[...'0123456789'].map((char) => advances[chars.indexOf(char)]!));

        table = new Map(chars.map((char, at) => [char, /\d/.test(char) ? digit : advances[at]!]));
        table.set('', widest);
        advanceTables.set(weight, table);
    }

    return table;
};

/** Digits are tabular and kerning is left out. A character the table lacks counts as the widest. */
export const textWidth = (text: string, weight: Weight, size: number): number => {
    const advances = advancesOf(weight);
    let units = 0;

    for (const char of text) {
        units += advances.get(char) ?? advances.get('')!;
    }

    return (units / 1000) * size;
};

/** A word wider than `width` starts a new line and stays whole there, or with `breaks` set to
 *  `anywhere` runs over as many lines as it fills. Blank text takes no line. */
export const wrappedLines = (
    text: string,
    width: number,
    weight: Weight,
    size: number,
    breaks: 'spaces' | 'anywhere' = 'spaces',
): number => {
    const words = text.split(/\s+/).filter(Boolean);
    const space = textWidth(' ', weight, size);
    let lines = 0;
    let line = Infinity;

    for (const word of words) {
        const wide = textWidth(word, weight, size);

        if (line + space + wide <= width) {
            line += space + wide;
        } else {
            lines += 1;
            line = wide;
        }

        if (breaks === 'anywhere' && wide > width) {
            line = 0;

            for (const char of word) {
                const step = textWidth(char, weight, size);

                if (line > 0 && line + step > width) {
                    lines += 1;
                    line = 0;
                }

                line += step;
            }
        }
    }

    return lines;
};
