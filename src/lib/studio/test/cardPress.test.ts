import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
    cardPressAction,
    dragLifts,
    type PressAction,
    pressAction,
    type PressZone,
    liveMenus,
    pressZone,
    type SelectTarget,
    selectionAfter,
} from '../../../components/organisms/Studio/canvas/cardPress.ts';

describe('pressAction', () => {
    const cases: [string, PressZone, boolean, PressAction][] = [
        ['mouse', 'handle', false, 'drag'],
        ['pen', 'handle', false, 'drag'],
        ['touch', 'handle', false, 'drag'],
        ['mouse', 'content', false, 'drag'],
        ['pen', 'content', false, 'drag'],
        ['touch', 'content', false, 'pan'],
        ['mouse', 'control', false, 'none'],
        ['pen', 'control', false, 'none'],
        ['touch', 'control', false, 'none'],
        ['mouse', 'handle', true, 'pan'],
        ['mouse', 'content', true, 'pan'],
        ['touch', 'handle', true, 'pan'],
        ['touch', 'content', true, 'pan'],
        ['mouse', 'control', true, 'none'],
        ['mouse', 'text', false, 'none'],
        ['pen', 'text', false, 'none'],
        ['touch', 'text', false, 'pan'],
        ['mouse', 'text', true, 'pan'],
        ['touch', 'text', true, 'pan'],
    ];

    for (const [pointerType, zone, readOnly, expected] of cases) {
        it(`${pointerType} on ${zone}${readOnly ? ', read-only' : ''} → ${expected}`, () => {
            assert.equal(pressAction({ pointerType, zone, readOnly }), expected);
        });
    }
});

describe('pressAction on a one-column canvas', () => {
    it('pans on a touch of the head or frame and still drags by mouse or pen', () => {
        const press = (pointerType: string) =>
            pressAction({ pointerType, zone: 'handle', readOnly: false, column: true });

        assert.equal(press('touch'), 'pan');
        assert.equal(press('mouse'), 'drag');
        assert.equal(press('pen'), 'drag');
    });
});

describe('dragLifts', () => {
    const cases: [string, number, number, boolean][] = [
        ['mouse', 0, 0, false],
        ['mouse', 3, 2, false],
        ['mouse', 4, 0, true],
        ['mouse', -3, -3, true],
        ['pen', 4, 0, true],
        ['touch', 4, 0, false],
        ['touch', 4, 4, false],
        ['touch', 0, -6, true],
    ];

    for (const [pointerType, dx, dy, lifts] of cases) {
        it(`${pointerType} moved (${dx}, ${dy}) ${lifts ? 'lifts' : 'waits'}`, () => {
            assert.equal(dragLifts(dx, dy, pointerType), lifts);
        });
    }
});

// A stand-in element: its ancestry is a list of selector-matching tags, so
// `closest` answers whether the element or an ancestor carries one.
type Fake = {
    tagName: string;
    marks: string[];
    parent: Fake | null;
    clientWidth: number;
    clientHeight: number;
    scrollWidth: number;
    scrollHeight: number;
    closest: (selector: string) => Fake | null;
    hasAttribute: (name: string) => boolean;
};

const MARKS: Record<string, string> = {
    '[data-card-box]': 'box',
    '[data-drag-handle]': 'handle',
    '[data-selectable]': 'selectable',
};

const ATTRIBUTES: Record<string, string> = {
    'data-draggable': 'draggable',
    'data-card-frame': 'frame',
};

// `size`: client and scroll width and height, for a scroll container.
const fake = (
    tagName: string,
    marks: string[],
    parent: Fake | null,
    size: Partial<Pick<Fake, 'clientWidth' | 'clientHeight' | 'scrollWidth' | 'scrollHeight'>> = {},
): Fake => {
    const node: Fake = {
        tagName,
        marks,
        parent,
        clientWidth: 0,
        clientHeight: 0,
        scrollWidth: 0,
        scrollHeight: 0,
        ...size,
        closest: (selector) => {
            const wanted = MARKS[selector];

            for (let at: Fake | null = node; at; at = at.parent) {
                const parts = selector.split(', ');
                const hit = wanted
                    ? at.marks.includes(wanted)
                    : parts.includes(at.tagName.toLowerCase()) ||
                      (parts.includes('[data-no-drag]') && at.marks.includes('nodrag'));

                if (hit) {
                    return at;
                }
            }

            return null;
        },
        hasAttribute: (name) => marks.includes(ATTRIBUTES[name] ?? ''),
    };

    return node;
};

describe('pressZone and cardPressAction', () => {
    const board = fake('DIV', [], null);
    const box = fake('DIV', ['box', 'draggable'], board);
    const article = fake('ARTICLE', [], box);
    const head = fake('HEADER', ['handle'], article);
    const title = fake('P', [], head);
    const pin = fake('BUTTON', [], head);
    const plot = fake('CANVAS', [], fake('DIV', [], article));
    const grip = fake('SPAN', ['nodrag'], box);

    it('names the zone under the press', () => {
        assert.equal(pressZone(box, box), 'handle');
        assert.equal(pressZone(article, box), 'handle');
        assert.equal(pressZone(title, box), 'handle');
        assert.equal(pressZone(pin, box), 'control');
        assert.equal(pressZone(plot, box), 'content');
        assert.equal(pressZone(grip, box), 'control');
    });

    it('moves a text card by the gaps in its wrapper, and keeps its text content', () => {
        const textInner = fake('DIV', ['frame'], fake('ARTICLE', [], box));
        const textHead = fake('HEADER', ['handle'], textInner);
        const textBody = fake('P', [], textInner);

        assert.equal(pressZone(textInner, box), 'handle');
        assert.equal(pressZone(fake('P', [], textHead), box), 'handle');
        assert.equal(pressZone(textBody, box), 'content');
        assert.equal(pressZone(fake('STRONG', [], textBody), box), 'content');
    });

    it('routes a press from the DOM', () => {
        assert.equal(cardPressAction({ target: board as never, pointerType: 'mouse' }), null);
        assert.equal(cardPressAction({ target: title as never, pointerType: 'mouse' }), 'drag');
        assert.equal(cardPressAction({ target: plot as never, pointerType: 'mouse' }), 'drag');
        assert.equal(cardPressAction({ target: plot as never, pointerType: 'touch' }), 'pan');
        assert.equal(cardPressAction({ target: title as never, pointerType: 'touch' }), 'drag');
        assert.equal(cardPressAction({ target: pin as never, pointerType: 'mouse' }), 'none');
    });

    it('selects a table body and a note text with a mouse, and pans them with a finger', () => {
        const tableWrap = fake('DIV', ['selectable'], fake('DIV', [], article));
        const cell = fake('TD', [], fake('TR', [], tableWrap));
        const sort = fake('BUTTON', [], fake('TH', [], tableWrap));
        const noteBody = fake('P', ['selectable'], fake('DIV', ['frame'], article));

        assert.equal(pressZone(cell, box), 'text');
        assert.equal(pressZone(noteBody, box), 'text');
        assert.equal(pressZone(sort, box), 'control');
        assert.equal(cardPressAction({ target: cell as never, pointerType: 'mouse' }), 'none');
        assert.equal(cardPressAction({ target: noteBody as never, pointerType: 'pen' }), 'none');
        assert.equal(cardPressAction({ target: cell as never, pointerType: 'touch' }), 'pan');
    });

    it('keeps a press on a scrollbar inside a card', () => {
        const size = { clientWidth: 200, clientHeight: 100, scrollWidth: 400, scrollHeight: 300 };
        const scroller = fake('DIV', [], article, size);
        const fits = fake('DIV', [], article, { ...size, scrollWidth: 200, scrollHeight: 100 });
        const press = (target: Fake, offsetX: number, offsetY: number) =>
            cardPressAction({
                target: target as never,
                pointerType: 'mouse',
                nativeEvent: { offsetX, offsetY },
            });

        assert.equal(press(scroller, 50, 50), 'drag');
        assert.equal(press(scroller, 204, 50), 'none');
        assert.equal(press(scroller, 50, 104), 'none');
        assert.equal(press(fits, 204, 104), 'drag');
    });

    it('pans from a card the reader cannot move', () => {
        const still = fake('DIV', ['box'], board);
        const text = fake('P', [], fake('ARTICLE', [], still));

        assert.equal(cardPressAction({ target: text as never, pointerType: 'mouse' }), 'pan');
    });
});

describe('selectionAfter', () => {
    const onCard = (zone: PressZone): SelectTarget => ({ card: 'a', zone });
    // target, moved, closed a menu, selected before → selected after
    // (undefined: unchanged).
    const cases: [
        string,
        SelectTarget,
        boolean,
        boolean,
        string | null,
        string | null | undefined,
    ][] = [
        ['a press on a card selects it', onCard('content'), false, false, null, 'a'],
        ['a press on its head row selects it', onCard('handle'), false, false, 'b', 'a'],
        ['a click in a table body selects it', onCard('text'), false, false, null, 'a'],
        ['a text selection selects nothing', onCard('text'), true, false, null, undefined],
        ['a second press clears it', onCard('content'), false, false, 'a', null],
        ['its controls keep the press', onCard('control'), false, false, null, undefined],
        ['a drag selects nothing', onCard('handle'), true, false, null, undefined],
        [
            'the press that closes a menu does nothing else',
            onCard('content'),
            false,
            true,
            null,
            undefined,
        ],
        ['a press on the empty sheet clears', 'grid', false, false, 'a', null],
        ['a pan of the empty sheet keeps it', 'grid', true, false, 'a', undefined],
        ['a press on a beacon keeps it', 'control', false, false, 'a', undefined],
    ];

    for (const [name, target, moved, closedMenu, selected, expected] of cases) {
        it(name, () => {
            assert.equal(selectionAfter({ target, moved, closedMenu, selected }), expected);
        });
    }
});

describe('liveMenus', () => {
    const live = new Set(['a', 'b']);
    const isLive = (id: string) => live.has(id);

    it('drops the menu of a card no longer on the sheet', () => {
        assert.deepEqual([...liveMenus(new Set(['a', 'gone']), isLive)], ['a']);
        assert.equal(liveMenus(new Set(['gone']), isLive).size, 0);
    });

    it('keeps the same set when every card is live', () => {
        const open = new Set(['a']);

        assert.equal(liveMenus(open, isLive), open);
    });
});
