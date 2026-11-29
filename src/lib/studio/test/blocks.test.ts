import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
    arrivalBlock,
    arrivalToShow,
    replyBlockTop,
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
            isNew: false,
        });
        assert.deepEqual(arrivalBlock(opened.b1!, opened, new Set(['b1'])), {
            top: 11,
            isNew: true,
        });
    });

    it('ignores a card that is fading out', () => {
        const slots = board({ ...a1, leaving: true }, stat('a2', 1, 11));

        assert.deepEqual(arrivalBlock(slots.a2!, slots, new Set(['a2'])), {
            top: 11,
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

describe('replyBlockTop', () => {
    const second = board(stat('a1', 1, 1), stat('a2', 1, 1, 22), stat('b1', 2, 11));
    const before = new Set(['a1', 'a2']);

    it("finds the top of the block a turn's cards landed in", () => {
        assert.equal(replyBlockTop(second, before), 11);
    });

    it('finds the old block for a replacement, which keeps its turn', () => {
        const swapped = board(stat('a1-new', 1, 1), stat('a2', 1, 1, 22), stat('b1', 2, 11));

        assert.equal(replyBlockTop(swapped, new Set(['a1', 'a2', 'b1'])), 1);
    });

    it('is null for a turn that landed no card', () => {
        assert.equal(replyBlockTop(second, new Set(['a1', 'a2', 'b1'])), null);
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
