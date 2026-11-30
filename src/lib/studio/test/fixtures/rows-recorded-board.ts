import type { Rect } from '../../../../components/organisms/Studio/canvas/layout.ts';

// A layout saved by the free-position canvas, with ids shortened. It holds a
// line chart beside a table (turn 1), then three key numbers down the left
// beside a ranking (one key number from turn 1, the rest from turn 2).
export const RECORDED_CARDS = [
    { id: 'a', small: false },
    { id: 'b', small: false },
    { id: 'c', small: true },
    { id: 'd', small: false },
    { id: 'e', small: true },
    { id: 'f', small: true },
];

export const RECORDED_LAYOUT: Record<string, Rect> = {
    a: { col: 0, row: 0, w: 22, h: 16 },
    b: { col: 23, row: 0, w: 22, h: 23 },
    c: { col: 0, row: 20, w: 20, h: 9 },
    d: { col: 21, row: 24, w: 22, h: 19 },
    e: { col: 0, row: 30, w: 20, h: 9 },
    f: { col: 0, row: 40, w: 20, h: 9 },
};

// A second saved layout, with ids shortened. The ranking sits one row lower
// than in the layout above, so it overlaps the first key number by under half
// that card's height while running alongside both key numbers.
export const STAGGERED_CARDS = [
    { id: 'a', small: false },
    { id: 'b', small: false },
    { id: 'c', small: true },
    { id: 'd', small: false },
    { id: 'e', small: true },
    { id: 'g', small: false },
    { id: 'h', small: true },
];

export const STAGGERED_LAYOUT: Record<string, Rect> = {
    a: { col: 0, row: 0, w: 22, h: 16 },
    b: { col: 23, row: 0, w: 22, h: 23 },
    c: { col: 0, row: 20, w: 20, h: 9 },
    d: { col: 21, row: 25, w: 22, h: 19 },
    e: { col: 0, row: 30, w: 20, h: 9 },
    g: { col: 0, row: 46, w: 22, h: 16 },
    h: { col: 23, row: 46, w: 20, h: 9 },
};
