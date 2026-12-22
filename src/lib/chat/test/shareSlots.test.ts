/**
 * The slots `shareForViewer` empties. dfo-apis maps an old share to a component page by the
 * same rule and reads the same cases (`tests/apis/presentation/components/share_slots.json`).
 * Change both files together: no check compares them.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { shareForViewer } from '../sharePrune.ts';

type Case = { name: string; kind: string; payload: unknown; filled: number[]; unshown: number[] };

const cases = JSON.parse(
    readFileSync(new URL('./fixtures/shareSlots.json', import.meta.url), 'utf8'),
) as Case[];

for (const { name, kind, payload, filled, unshown } of cases) {
    test(`shareForViewer: ${name}`, () => {
        const slots = filled.map((slot) => ({
            slot,
            card: { component_id: 'cmp_a', revision: 1 },
        }));
        const emptied = shareForViewer({ kind, payload, slots })
            .slots.filter(({ card }) => card === null)
            .map(({ slot }) => slot);

        assert.deepEqual(emptied, unshown);
    });
}
