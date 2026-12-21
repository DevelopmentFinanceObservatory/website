import assert from 'node:assert/strict';
import test from 'node:test';

import {
    createOutlineView,
    takesOutline,
} from '../../../components/organisms/Studio/canvas/outlineView.ts';

const BOARD = {};
const glide = (top: number, holds = true) => ({ top: () => top, holds: () => holds });
const quiet = { drew: false, readerAt: 0, cols: 46 };

// Turn 2's outline on BOARD, which took the view from 100 to `top`.
const outlined = (top?: number, holds = true) => {
    const view = createOutlineView();

    view.stand(2, BOARD);
    if (top !== undefined) view.moved({ from: 100, cols: 46, at: 5, glide: glide(top, holds) });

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

test("a batch takes the outline's place only at the outline's corner, for its own turn", () => {
    const at = (col: number, row: number, turn = 2) => ({ turn, col, row });
    const outline = { ...at(23, 0), expected: true, leaving: true };
    const batch = (...corners: ReturnType<typeof at>[]) =>
        corners.map((corner) => ({ ...corner, expected: false, leaving: false }));

    assert.equal(takesOutline(batch(at(23, 0), at(0, 21)), [outline]), true);
    assert.equal(takesOutline(batch(at(0, 21)), [outline]), false);
    assert.equal(takesOutline(batch(at(23, 0, 3)), [outline]), false);
    assert.equal(takesOutline(batch(at(23, 0)), [{ ...outline, leaving: false }]), false);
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

test('an outline is forgotten on another conversation’s board, and once its turn ends with a card', () => {
    const other = {};

    assert.equal(outlined(450).replaced(2, other), false);
    assert.equal(outlined(450).ended(2, other, quiet), null);

    const drew = outlined(450);

    drew.ended(2, BOARD, { ...quiet, drew: true });
    assert.equal(drew.replaced(2, BOARD), false);
});
