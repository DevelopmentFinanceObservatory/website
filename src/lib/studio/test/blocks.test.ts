import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
    arrivalBlock,
    arrivalToShow,
    blockOf,
    outlinedTurn,
    replyBlock,
    revealOffset,
} from '../../../components/organisms/Studio/canvas/blocks.ts';
import type { Slot, Slots } from '../../../components/organisms/Studio/canvas/layout.ts';
import type { KeyNumberWidget } from '../../chat/widgets.ts';

// A stat card of `turn` at `row`, as the rows engine derives it.
const stat = (id: string, turn: number, row: number, col = 1): Slot => ({
    col,
    row,
    w: 20,
    h: 9,
    z: 1,
    widget: { kind: 'key_number', id, label: id, value: '1', turn } as KeyNumberWidget,
});

const board = (...slots: Slot[]): Slots =>
    Object.fromEntries(slots.map((slot) => [slot.widget.id, slot]));

describe('arrivalBlock', () => {
    const a1 = stat('a1', 1, 1);

    it('tells a new block from a card joining one', () => {
        const joined = board(a1, stat('a2', 1, 1, 22));
        const opened = board(a1, stat('b1', 2, 11));

        assert.deepEqual(arrivalBlock(joined.a2!, joined, new Set(['a2'])), {
            top: 1,
            bottom: 10,
            shares: false,
            isNew: false,
        });
        assert.deepEqual(arrivalBlock(opened.b1!, opened, new Set(['b1'])), {
            top: 11,
            bottom: 20,
            shares: false,
            isNew: true,
        });
    });

    it('ignores a card that is fading out', () => {
        const slots = board({ ...a1, leaving: true }, stat('a2', 1, 11));

        assert.deepEqual(arrivalBlock(slots.a2!, slots, new Set(['a2'])), {
            top: 11,
            bottom: 20,
            shares: false,
            isNew: true,
        });
    });
});

describe('revealOffset', () => {
    const view = { scroll: 100, size: 500, hidden: 120, lead: 20 };

    it('leaves a span that shows above the prompt', () => {
        assert.equal(revealOffset({ ...view, start: 120, end: 470 }), null);
    });

    it('scrolls just far enough to lift a span clear of the prompt', () => {
        assert.equal(revealOffset({ ...view, start: 300, end: 600 }), 220);
    });

    it('shows the start of a span above the view, or one taller than the room', () => {
        assert.equal(revealOffset({ ...view, start: 50, end: 150 }), 30);
        assert.equal(revealOffset({ ...view, start: 300, end: 800 }), 280);
    });
});

describe('replyBlock', () => {
    const second = board(stat('a1', 1, 1), stat('a2', 1, 1, 22), stat('b1', 2, 11));
    const before = new Set(['a1', 'a2']);

    it("finds the top of the block a turn's cards landed in", () => {
        assert.deepEqual(replyBlock(second, before), {
            top: 11,
            bottom: 20,
            shares: false,
        });
    });

    it('finds the old block for a replacement, which keeps its turn', () => {
        const swapped = board(stat('a1-new', 1, 1), stat('a2', 1, 1, 22), stat('b1', 2, 11));

        assert.equal(replyBlock(swapped, new Set(['a1', 'a2', 'b1']))?.top, 1);
    });

    it('is null for a turn that landed no card', () => {
        assert.equal(replyBlock(second, new Set(['a1', 'a2', 'b1'])), null);
    });
});

describe('a block and the view', () => {
    const asked = { ...stat('a1', 1, 1), h: 18 };
    const view = { scroll: 0, size: 24, lead: 1 };
    const reveal = ({ top, bottom }: { top: number; bottom: number }, scroll = 0) =>
        revealOffset({ ...view, scroll, start: top, end: bottom });

    it('shares its first line with another question, also under a short card beside a tall one', () => {
        const others = [asked];

        assert.equal(blockOf([stat('b1', 2, 1, 22)], others).shares, true);
        assert.equal(blockOf([stat('b1', 2, 10, 22)], others).shares, true);
        assert.equal(blockOf([stat('b1', 2, 20)], others).shares, false);
        assert.equal(blockOf([stat('b1', 2, 20), stat('b2', 2, 1, 22)], others).shares, true);
    });

    it('takes every live card of the question, and no card that is fading', () => {
        const slots = board(asked, stat('b1', 2, 1, 22), stat('b2', 2, 20), {
            ...stat('c1', 3, 20, 22),
            leaving: true,
        });
        const block = { top: 1, bottom: 29, shares: true };

        assert.deepEqual(arrivalBlock(slots.b2!, slots, new Set(['b1', 'b2'])), {
            ...block,
            isNew: true,
        });
        assert.deepEqual(replyBlock(slots, new Set(['a1'])), block);
        assert.equal(arrivalBlock(asked, board(asked), new Set()).shares, false);
    });

    it('a shared block in sight moves nothing, one below moves the least, and a taller one shows its top', () => {
        assert.equal(reveal(blockOf([stat('b1', 2, 10, 22)], [asked])), null);
        assert.equal(reveal(blockOf([stat('b1', 2, 20, 22)], [{ ...asked, row: 12 }])), 5);
        assert.equal(reveal(blockOf([stat('b1', 2, 5, 22), stat('b2', 2, 30)], [asked])), 4);
    });
});

describe('the card of a batch the view moves to', () => {
    const seated = new Set(['b']);
    const quiet = (id: string) => seated.has(id);

    it('is the newest card not seated in a placeholder, though the newest is seated', () => {
        assert.equal(arrivalToShow(['a', 'b'], quiet), 'a');
    });

    it('is the newest card when none is seated, and none when all are', () => {
        assert.equal(arrivalToShow(['a', 'c']), 'c');
        assert.equal(arrivalToShow(['b'], quiet), null);
    });
});

it('a card joins an answer on show only where an outline of its turn stands or was taken', () => {
    const outline = (leaving: boolean, taken = false, turn = 2) => ({ turn, leaving, taken });
    const cases: [ghost: ReturnType<typeof outline>, joins: boolean][] = [
        [outline(false), true],
        [outline(true, true), true],
        [outline(true), false],
        [outline(false, false, 3), false],
    ];

    for (const [ghost, joins] of cases) {
        assert.equal(outlinedTurn(2, [ghost]), joins, JSON.stringify(ghost));
    }
});
