import type { Rect } from '@/components/organisms/Studio/canvas/layout';

// The Studio's grid at 70%, so the cards read as a miniature of the real sheet. Everything in the
// box uses this cell.
export const SCALE = 0.7;

const COPY_W = 35;
const COPY_H = 12;

export type Grid = { cols: number; rows: number; copy: Rect };

export const gridFor = (width: number, height: number, cell: number): Grid => {
    const cols = Math.floor(width / cell);
    const rows = Math.floor(height / cell);

    return {
        cols,
        rows,
        copy: {
            col: Math.floor((cols - COPY_W) / 2),
            row: Math.floor((rows - COPY_H) / 2),
            w: COPY_W,
            h: COPY_H,
        },
    };
};
