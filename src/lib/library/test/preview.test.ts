import assert from 'node:assert/strict';
import { test } from 'node:test';

import { previewText } from '../preview.ts';

const TITLE = 'Climate finance, 2024';
const LONG_TITLE =
    'How climate finance from development banks reached low-income economies, 2010 to 2024';
const NAME =
    'Joint Report on Multilateral Development Banks’ Climate Finance, with the annexes for low-income economies, 2024';
const names = (count: number) => Array.from({ length: count }, (_, at) => `${at + 1} ${NAME}`);

test('a preview card names every source whole while they fit', () => {
    assert.equal(previewText(TITLE, []).sources, '');
    assert.equal(previewText(TITLE, ['OECD DAC1', NAME]).sources, `OECD DAC1 · ${NAME}`);

    // A longer list steps the sources down, then the title, before a name goes.
    const steps = [1, 2, 3, 4].map((count) => previewText(LONG_TITLE, names(count)));

    assert.ok(steps.every(({ sources }, at) => sources === names(at + 1).join(' · ')));
    assert.ok(steps[0]!.sourcesSize > steps[3]!.sourcesSize);
    assert.ok(steps[0]!.titleSize > steps[3]!.titleSize);
});

test('a list too long for a preview card ends in the count of the names left out', () => {
    const { sources } = previewText(LONG_TITLE, names(12));
    const [, shown, left] = /^(.*) \+(\d+)\u00a0more$/.exec(sources)!;

    assert.equal(shown, names(12 - Number(left)).join(' · '));
    // One name stays whole however long it is.
    assert.equal(previewText(TITLE, [NAME.repeat(9)]).sources, NAME.repeat(9));
});
