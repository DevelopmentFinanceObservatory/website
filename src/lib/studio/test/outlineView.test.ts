import assert from 'node:assert/strict';
import test from 'node:test';

import {
    createOutlineView,
    takesOutline,
} from '../../../components/organisms/Studio/canvas/outlineView.ts';

const BOARD = {};
const glide = (top: number, holds = true) => ({ top: () => top, holds: () => holds });
const quiet = { drew: false, waits: false, readerAt: 0, cols: 46 };

// Turn 2's outline on BOARD, which took the view from 100 to `top`.
const outlined = (top?: number, holds = true) => {
    const view = createOutlineView();

    view.stand(2, BOARD);
    if (top !== undefined) view.moved({ from: 100, cols: 46, at: 5, glide: glide(top, holds) }, 0);

    return view;
};

test('a batch leaves the view alone only when the outline it replaces moved it', () => {
    assert.equal(outlined(450).replaced(2, BOARD), true);
    // Already in view, or sent to where the view stood.
    assert.equal(outlined().replaced(2, BOARD), false);
    assert.equal(outlined(100).replaced(2, BOARD), false);
    assert.equal(outlined(450).replaced(3, BOARD), false);

    const view = outlined(450);

    view.replaced(2, BOARD);
    assert.equal(view.replaced(2, BOARD), false, 'a later batch is revealed');
});

test("a batch takes the outline's place only in the outline's element, at its corner", () => {
    const at = (mark: number, col: number, row: number) => ({ mark, col, row, expected: false });
    const outline = { ...at(1, 23, 0), expected: true };

    assert.equal(takesOutline([at(1, 23, 0), at(2, 0, 21)], [outline]), true);
    assert.equal(takesOutline([at(1, 0, 21)], [outline]), false);
    assert.equal(takesOutline([at(2, 23, 0)], [outline]), false);
    assert.equal(takesOutline([at(1, 23, 0)], [{ ...outline, expected: false }]), false);
});

test('a turn that drew nothing goes back to where the outline found the view, unless the view is the reader’s', () => {
    assert.equal(outlined(450).ended(2, BOARD, quiet), 100);
    assert.equal(outlined().ended(2, BOARD, quiet), null);
    assert.equal(outlined(450, false).ended(2, BOARD, quiet), null);

    for (const change of [{ drew: true }, { readerAt: 6 }, { cols: 40 }]) {
        assert.equal(outlined(450).ended(2, BOARD, { ...quiet, ...change }), null);
    }

    const jumped = outlined(450);

    jumped.jumped();
    assert.equal(jumped.ended(2, BOARD, quiet), null);
});

test('a batch that takes the outline’s place keeps the way back until the turn ends', () => {
    const failed = outlined(450);

    failed.replaced(2, BOARD);
    assert.equal(failed.ended(2, BOARD, quiet), 100);

    // A batch that moves the view on from the outline goes back as far.
    const again = outlined(450);

    again.replaced(2, BOARD);
    again.moved({ from: 450, cols: 46, at: 6, glide: glide(700) }, 0);
    assert.equal(again.ended(2, BOARD, quiet), 100);

    // One the reader used the canvas before goes back to where they were.
    const used = outlined(450);

    used.replaced(2, BOARD);
    used.moved({ from: 450, cols: 46, at: 8, glide: glide(600) }, 6);
    assert.equal(used.ended(2, BOARD, { ...quiet, readerAt: 6 }), 450);

    // It goes back only to where something else had put the view, and only
    // while the rows wrap as they did then.
    for (const [holds, cols] of [
        [false, 46],
        [true, 40],
    ] as const) {
        const moved = outlined(450, holds);

        moved.replaced(2, BOARD);
        moved.moved({ from: 300, cols, at: 6, glide: glide(700) }, 0);
        assert.equal(moved.ended(2, BOARD, { ...quiet, cols }), 300);
    }

    // A batch with no outline ahead of it.
    const alone = createOutlineView();

    assert.equal(alone.replaced(2, BOARD), false);
    alone.moved({ from: 60, cols: 46, at: 5, glide: glide(450) }, 0);
    assert.equal(alone.ended(2, BOARD, quiet), 60);
});

test('a pause that leaves the turn’s outline standing keeps the way back for the turn’s end', () => {
    const view = outlined(450);

    assert.equal(view.ended(2, BOARD, { ...quiet, waits: true }), null);
    assert.equal(view.ended(2, BOARD, quiet), 100);
});

test('an outline is forgotten on another conversation’s board, and once its turn ends with a card', () => {
    const other = {};

    assert.equal(outlined(450).replaced(2, other), false);
    assert.equal(outlined(450).ended(2, other, quiet), null);

    const drew = outlined(450);

    drew.ended(2, BOARD, { ...quiet, drew: true });
    assert.equal(drew.replaced(2, BOARD), false);
});
