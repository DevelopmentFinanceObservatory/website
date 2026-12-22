import assert from 'node:assert/strict';
import test from 'node:test';

import {
    type SlotSharedEdit,
    sharedEditTouched,
    sharedMethodEdit,
    withSharedEdit,
} from '../sharedEdit.ts';
import { sharedUnitEdit, unitConversion } from '../unitPicker.ts';
import type { HydratedPart, PartSpec, Spec } from '../types.ts';
import { definite, readable, resolution } from './fixtures/resolution.ts';
import { fixtures, methodBound } from './fixtures/index.ts';
import { unitAid } from './fixtures/unit-conversion.ts';

/** `body`'s first part, settled, holding `spec` in place of its own. */
function partHolding(
    spec: (read: Spec) => PartSpec,
    body: unknown = fixtures['definite-single'],
): HydratedPart {
    const part = definite(resolution(body).parts[0]);
    const held = spec(readable(part.spec));

    return {
        index: 0,
        variableText: part.variable_text ?? null,
        part: { ...part, spec: held },
        hydratedSpec: held,
        observationsPending: false,
        phase: 'done',
        editError: null,
    };
}

const toGhana: SlotSharedEdit = {
    axis: 'where',
    binding: {
        kind: 'value',
        value: { value_kind: 'entity', ref: { ref: 'country/GHA', label: 'Ghana' } },
    },
    entityRole: 'observationAbout',
};

// A spec flagged unreadable still takes the edit when it carries the slots and identity the edit
// reads; one carrying neither has nothing to edit.
for (const [name, spec, touched] of [
    ['a readable spec', (read: Spec): PartSpec => read, true],
    [
        'an unreadable spec with its slots',
        (read: Spec): PartSpec => ({ ...read, stat_vars_unreadable: true }),
        true,
    ],
    [
        'an unreadable spec without its slots',
        (read: Spec): PartSpec => ({
            spec_id: read.spec_id,
            definition: read.definition,
            stat_vars_unreadable: true,
        }),
        false,
    ],
] as const) {
    test(`a shared where edit ${touched ? 'rewrites' : 'skips'} ${name}`, () => {
        const part = partHolding(spec);

        assert.deepEqual(sharedEditTouched([part], toGhana, {}), touched ? [0] : []);

        if (touched) {
            const { identity } = readable(
                definite(resolution(fixtures['definite-single']).parts[0]).spec,
            );

            assert.ok(identity && part.hydratedSpec);
            assert.deepEqual(withSharedEdit(identity, part.hydratedSpec, toGhana).entities, {
                observationAbout: ['country/GHA'],
            });
        }
    });
}

const WITHDRAWN = [{ code: 'observations_withdrawn', severity: 'warn', message: 'withdrawn' }];

/** `part` twice, the first with `spec` changed so that it cannot serve the
 *  pick, then the same pair with that first part's data withdrawn. */
const besideOne = (part: HydratedPart, narrow: (spec: PartSpec) => PartSpec) => {
    const first = { ...part, index: 0, hydratedSpec: narrow(part.hydratedSpec!) };
    const second = { ...part, index: 1 };

    return {
        served: [first, second],
        withdrawn: [{ ...first, part: { ...first.part!, warnings: WITHDRAWN } }, second],
    } as Record<'served' | 'withdrawn', HydratedPart[]>;
};

test('a shared unit pick goes out when only a withdrawn part cannot serve it', () => {
    const { served, withdrawn } = besideOne(
        partHolding((read) => read, unitAid),
        (spec) => {
            const offer = unitConversion(spec)!;

            return {
                ...spec,
                unit_conversion: {
                    ...offer,
                    currencies: offer.currencies.filter(({ code }) => code !== 'EUR'),
                },
            };
        },
    );
    const euros = { currency: 'EUR', prices: 'current' } as const;

    assert.equal(sharedUnitEdit(served, euros), null);
    assert.deepEqual(sharedUnitEdit(withdrawn, euros)?.touched, [1]);
});

test('a shared method pick goes out when only a withdrawn part cannot serve it', () => {
    const ref = 'MOSPISecondAdvanceEstimates';
    const { served, withdrawn } = besideOne(
        partHolding((read) => read, methodBound),
        (spec) =>
            ({
                ...spec,
                facet_options: (spec.facet_options ?? []).map((entry) => ({
                    ...entry,
                    options: (entry.options ?? []).filter(
                        (option) => (option.value as { ref?: { ref?: string } }).ref?.ref !== ref,
                    ),
                })),
            }) as PartSpec,
    );
    const binding = { state: 'value', ref } as const;

    assert.equal(sharedMethodEdit(served, binding), null);
    assert.deepEqual(sharedMethodEdit(withdrawn, binding)?.touched, [1]);
});

test('a shared where edit leaves a withdrawn part alone', () => {
    const { served, withdrawn } = besideOne(
        partHolding((read) => read),
        (spec) => spec,
    );

    assert.deepEqual(sharedEditTouched(served, toGhana, {}), [0, 1]);
    assert.deepEqual(sharedEditTouched(withdrawn, toGhana, {}), [1]);
});
