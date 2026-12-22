/**
 * `download.ts`: which clicks on a download link the browser handles. A
 * Library card's Download link runs its in-page fetch on every other click.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { followsNatively } from '../download.ts';

const PLAIN = { button: 0, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false };

test('followsNatively: only a plain primary click stays with the page', () => {
    for (const [label, event, native] of [
        ['a plain primary click', PLAIN, false],
        ['a middle click', { ...PLAIN, button: 1 }, true],
        ['a secondary click', { ...PLAIN, button: 2 }, true],
        ['a command-click', { ...PLAIN, metaKey: true }, true],
        ['a control-click', { ...PLAIN, ctrlKey: true }, true],
        ['a shift-click', { ...PLAIN, shiftKey: true }, true],
        ['an option-click', { ...PLAIN, altKey: true }, true],
    ] as const) {
        assert.equal(followsNatively(event), native, label);
    }
});
