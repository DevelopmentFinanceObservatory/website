import assert from 'node:assert/strict';
import test from 'node:test';

import { isAssumptions } from '../assumptions.ts';

test('a list of assumptions reads within its bounds, and a malformed one is refused', () => {
    const oda = {
        kind: 'declared_default',
        binding_ref: 'how:flowType',
        refs: ['ODA'],
        text: 'official development assistance',
    };
    const scope = { kind: 'place_scope', binding_ref: 'where:', refs: [], text: 'every country' };
    // The wire's `refs` is optional, so an item without it reads.
    const donors = { kind: 'open_role', binding_ref: 'origin:', text: 'every donor' };
    const germany = {
        kind: 'name_corrected',
        binding_ref: 'origin:',
        refs: ['country/DEU'],
        text: '"Germny" read as Germany',
        asked: 'Germny',
    };

    assert.ok(isAssumptions([oda, scope]));
    assert.ok(isAssumptions([donors]));
    assert.ok(isAssumptions([germany]));
    assert.ok(isAssumptions([]));

    for (const malformed of [
        oda,
        [{ ...oda, kind: 'guess' }],
        [{ ...oda, refs: [27] }],
        [{ ...oda, refs: null }],
        [{ ...oda, text: null }],
        [{ ...oda, note: 'extra' }],
        [{ ...germany, asked: '' }],
        [{ ...germany, asked: 'a'.repeat(201) }],
        [{ ...germany, asked: 7 }],
        [{ ...oda, text: '' }],
        [{ ...oda, text: 'a'.repeat(201) }],
        [{ ...oda, refs: ['ODA', 'OOF'] }],
        [{ ...oda, refs: ['r'.repeat(1025)] }],
        [{ ...oda, binding_ref: 'b'.repeat(1037) }],
        Array.from({ length: 68 }, () => scope),
    ]) {
        assert.equal(isAssumptions(malformed), false, JSON.stringify(malformed));
    }
});
