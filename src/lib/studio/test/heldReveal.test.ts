/**
 * When the canvas goes to the card the session panel holds (heldReveal.ts),
 * over the panel's timings: a press or the panel's button, the width moving a
 * moment later, and the columns committed once it holds.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { createHeldReveal } from '../../../components/organisms/Studio/canvas/heldReveal.ts';

const WIDE = 70;
const NARROW = 48;

// A canvas whose steps each draw it once, as Whiteboard's effects do, and tell
// whether the view goes to the held card.
const canvas = () => {
    const reveal = createHeldReveal();
    const now = { id: null as string | null, cols: WIDE, beside: false, reserved: false };
    let atRest = true;
    let readerAt = -Infinity;
    let busy = false;

    return {
        step: (at: number, change: Partial<typeof now> & { atRest?: boolean }) => {
            const { atRest: rest = atRest, ...held } = change;

            atRest = rest;
            Object.assign(now, held);
            reveal.drawn({ ...now }, at);

            return reveal.take({ atRest, readerAt, busy });
        },
        waited: () => reveal.take({ atRest, waited: true, readerAt, busy }),
        reader: (at: number) => {
            readerAt = at;
        },
        busy: (on: boolean) => {
            busy = on;
        },
        jumped: reveal.jumped,
    };
};

// Card `a` held at 100 as the panel opens, with the width moving from 120.
const opening = () => {
    const board = canvas();

    board.reader(99);
    assert.equal(board.step(100, { id: 'a', beside: true }), false, 'the width has yet to move');
    assert.equal(board.step(120, { atRest: false }), false);

    return board;
};

// The same once the rows have come to rest at the new width.
const opened = () => {
    const board = opening();

    assert.equal(board.step(630, { cols: NARROW }), false, 'the cards have yet to measure');
    assert.equal(board.step(700, { atRest: true }), true);

    return board;
};

test('a card held as the panel opens is revealed once, on the rows at rest', () => {
    const board = opened();

    assert.equal(board.step(710, { atRest: false }), false);
    assert.equal(board.step(720, { atRest: true }), false);
    assert.equal(board.waited(), false);
});

test('a card held beside an open panel, or in columns that kept room for it, waits for no new columns', () => {
    const board = opened();

    board.reader(2000);
    assert.equal(board.step(2001, { id: 'b' }), true);

    const reserved = canvas();

    reserved.step(0, { reserved: true });
    assert.equal(
        reserved.step(100, { id: 'a', beside: true, reserved: false, atRest: false }),
        false,
    );
    assert.equal(reserved.step(400, { atRest: true }), true);
});

test('a card pressed while the panel slides is revealed on the rows at rest', () => {
    const pressed = opening();

    pressed.reader(399);
    assert.equal(pressed.step(400, { id: 'b' }), false);
    pressed.step(630, { cols: NARROW });
    assert.equal(pressed.step(700, { atRest: true }), true);

    // The panel opened with its button, and the card pressed after.
    const button = canvas();

    button.step(100, { beside: true });
    button.step(120, { atRest: false });
    button.reader(399);
    assert.equal(button.step(400, { id: 'a' }), false);
    button.step(630, { cols: NARROW });
    assert.equal(button.step(700, { atRest: true }), true);
});

test('a rewrap follows the held card until the reader uses the canvas, and never after', () => {
    const close = (board: ReturnType<typeof canvas>) => {
        board.step(3500, { beside: false, atRest: false });
        board.step(4030, { cols: WIDE });

        return board.step(4100, { atRest: true });
    };

    assert.equal(close(opened()), true);

    const scrolled = opened();

    scrolled.reader(3000);
    assert.equal(close(scrolled), false);

    const jumped = opened();

    jumped.jumped();
    assert.equal(close(jumped), false);

    const released = opened();

    released.step(3000, { id: null });
    assert.equal(close(released), false);

    // A scroll as the panel opens ends the first reveal too.
    const early = opening();

    early.reader(300);
    early.step(630, { cols: NARROW });
    assert.equal(early.step(700, { atRest: true }), false);
});

test('a reveal due while the reader drags, pans or resizes is dropped', () => {
    const board = opened();

    board.busy(true);
    board.step(3500, { atRest: false });
    board.step(4030, { cols: WIDE });
    assert.equal(board.step(4100, { atRest: true }), false);
    board.busy(false);
    assert.equal(board.step(4200, {}), false);
});

test('a reveal that has waited goes on the rows there are, and a later rewrap is followed', () => {
    const unmeasured = canvas();

    unmeasured.step(100, { id: 'a', atRest: false });
    assert.equal(unmeasured.waited(), true);
    assert.equal(unmeasured.step(1200, { atRest: true }), false);
    unmeasured.step(1500, { cols: NARROW, atRest: false });
    assert.equal(unmeasured.step(1600, { atRest: true }), true);

    // The panel opened and the width never moved.
    const still = canvas();

    assert.equal(still.step(100, { id: 'a', beside: true }), false);
    assert.equal(still.waited(), true);
});
