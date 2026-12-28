import assert from 'node:assert/strict';
import test from 'node:test';

import type { SlotOption } from '../types.ts';
import {
    currentEntityDcid,
    entitySlotOptions,
    isLevelScopedOptions,
    partitionLevelOptions,
    placeEditorScopes,
    primaryStatVarLabel,
} from '../view.ts';
import { fixtures, specFixtureNames } from './fixtures/index.ts';
import { partialSpec } from './fixtures/partial.ts';
import { resolution, specsOf } from './fixtures/resolution.ts';

test('primaryStatVarLabel names the measure, then the shape', () => {
    const spec = partialSpec({ shape: { label: 'Development finance' } });

    assert.equal(primaryStatVarLabel(spec), 'Development finance');
    assert.equal(primaryStatVarLabel({ ...spec, measure_label: 'GDP (nominal)' }), 'GDP (nominal)');
});

test('placeEditorScopes asks for peers only on a directional role (the door ignores for.scope there, dfo-apis#879)', () => {
    assert.deepEqual(placeEditorScopes('origin'), ['peers']);
    assert.deepEqual(placeEditorScopes('destination'), ['peers']);
});

test('placeEditorScopes asks for both peers and children on the observationAbout path with one place bound', () => {
    assert.deepEqual(placeEditorScopes('observationAbout'), ['peers', 'children']);
    assert.deepEqual(placeEditorScopes(undefined), ['peers', 'children']);
});

test('placeEditorScopes drops children once more than one place is bound (children_anchor_ambiguous)', () => {
    assert.deepEqual(placeEditorScopes(undefined, 2), ['peers']);
    assert.deepEqual(placeEditorScopes('observationAbout', 2), ['peers']);
});

test('isLevelScopedOptions is true once relation is populated on the list', () => {
    assert.equal(
        isLevelScopedOptions([
            {
                value: { value_kind: 'enum_value', ref: { ref: 'x', label: 'X' } },
                relation: 'root',
            },
        ]),
        true,
    );
});

test('isLevelScopedOptions is false for a flat/seed option list (relation absent)', () => {
    assert.equal(
        isLevelScopedOptions([
            { value: { value_kind: 'enum_value', ref: { ref: 'x', label: 'X' } } },
        ]),
        false,
    );
});

test('isLevelScopedOptions is false for an empty option list', () => {
    assert.equal(isLevelScopedOptions([]), false);
});

test("partitionLevelOptions splits a bound node's neighbours into one parent and its children", () => {
    const parent: SlotOption = {
        value: {
            value_kind: 'enum_value',
            ref: { ref: 'infectious', label: 'Infectious disease control' },
        },
        relation: 'parent',
        member_count: 1204,
    };
    const child: SlotOption = {
        value: { value_kind: 'enum_value', ref: { ref: 'tb', label: 'Tuberculosis control' } },
        relation: 'child',
        member_count: 88,
    };

    const partition = partitionLevelOptions([parent, child]);

    assert.equal(partition.parent, parent);
    assert.deepEqual(partition.children, [child]);
    assert.deepEqual(partition.roots, []);
});

test('partitionLevelOptions reads every entry as a root when the slot is unbound or its code system is flat', () => {
    const roots: SlotOption[] = [
        {
            value: { value_kind: 'enum_value', ref: { ref: 'a', label: 'A' } },
            relation: 'root',
            member_count: 5,
        },
        {
            value: { value_kind: 'enum_value', ref: { ref: 'b', label: 'B' } },
            relation: 'root',
            member_count: 2,
        },
    ];

    const partition = partitionLevelOptions(roots);

    assert.equal(partition.parent, null);
    assert.deepEqual(partition.children, []);
    assert.deepEqual(partition.roots, roots);
});

test('entitySlotOptions reads the requested directional axis rather than assuming origin', () => {
    const options = [
        { value: { value_kind: 'entity' as const, ref: { ref: 'donor-1', label: 'Donor' } } },
    ];
    const kenya = [
        { value: { value_kind: 'entity' as const, ref: { ref: 'country/KEN', label: 'Kenya' } } },
    ];
    const entries = {
        'spec-1': [
            { role: 'origin' as const, options, truncated: false },
            { role: 'destination' as const, options: kenya, truncated: true },
        ],
    };

    assert.deepEqual(entitySlotOptions({ spec_id: 'spec-1' }, entries, 'origin'), options);
    assert.deepEqual(entitySlotOptions({ spec_id: 'spec-1' }, entries, 'destination'), kenya);
});

test('entitySlotOptions returns nothing when the requested directional axis is absent', () => {
    assert.deepEqual(
        entitySlotOptions(
            { spec_id: 'spec-1' },
            {
                'spec-1': [
                    {
                        role: 'destination',
                        options: [],
                        truncated: false,
                    },
                ],
            },
            'origin',
        ),
        [],
    );
});

test("currentEntityDcid reads a ResolvedEntity's flat role string and bare-string ref", () => {
    assert.equal(
        currentEntityDcid({ entities: [{ ref: 'country/FRA', role: 'origin' }] }, 'origin'),
        'country/FRA',
    );
});

test('currentEntityDcid is undefined with no entity in the requested role', () => {
    assert.equal(
        currentEntityDcid(
            { entities: [{ ref: 'country/USA', role: 'observationAbout' }] },
            'origin',
        ),
        undefined,
    );
});

for (const name of specFixtureNames) {
    test(`${name}: every spec names a primary StatVar label`, () => {
        for (const spec of resolution(fixtures[name]).parts.flatMap(specsOf)) {
            assert.equal(typeof primaryStatVarLabel(spec), 'string');
        }
    });
}
