/* eslint-disable @typescript-eslint/no-explicit-any -- these tests read the flat spec shape normalizeResponse returns, as view.ts does */
import assert from 'node:assert/strict';
import test from 'node:test';

import { withFacetEdit } from '../promote.ts';
import type { BaseIdentity, IdentityFacetBinding, SpecObservations } from '../types.ts';
import {
    ANY_METHOD_LABEL,
    flattenRows,
    formatMethod,
    methodCellText,
    methodPicker,
    NO_METHOD_LABEL,
    sharedMethodPicker,
    sharedMethodServes,
    sourceMenuRefs,
    sourceSlotOptions,
} from '../view.ts';
import { methodBound, methodUnbound } from './fixtures/index.ts';
import { LIVE_METHOD_OPTIONS, noMethodBody } from './fixtures/no-method.ts';
import { definite, resolution } from './fixtures/resolution.ts';

const specOf = (body: unknown): any => definite(resolution(body).parts[0]).spec;

/** The unbound fixture's spec as a StatVar with recorded values and one
 *  projection facet would arrive. The served series' facet states no method
 *  (the axis is absent from the sparse map, and so from resolved.facets),
 *  and the only method option is `Estimated`. */
const recordedSpec = (): any => {
    const spec = structuredClone(specOf(methodUnbound));

    for (const series of spec.observations.series) {
        delete series.facet.measurementMethod;
    }
    delete spec.facets.measurementMethod;
    spec.facet_options = spec.facet_options.map((entry: any) =>
        entry.axis === 'measurementMethod'
            ? {
                  ...entry,
                  options: [
                      {
                          value: {
                              ref: { ref: 'Estimated', label: 'Estimated' },
                              value_kind: 'enum_value',
                          },
                      },
                  ],
              }
            : entry,
    );

    return spec;
};

test('flattenRows carries the served series method label on every row', () => {
    const rows = flattenRows(specOf(methodUnbound));

    assert.ok(rows.length > 0);
    for (const row of rows) {
        assert.equal(row.method, 'Current Price With Base Year as 2011 - 12');
    }
});

test('flattenRows reads null for a series whose facet states no method', () => {
    const rows = flattenRows(recordedSpec());

    assert.ok(rows.length > 0);
    for (const row of rows) {
        assert.equal(row.method, null);
    }
});

test('formatMethod prefers the graph label, else the dcid tail, de-camel-cased', () => {
    assert.equal(formatMethod({ ref: 'Estimated', label: null }), 'Estimated');
    assert.equal(formatMethod({ ref: 'dcAggregate/Census' }), 'Census');
    assert.equal(
        formatMethod({ ref: 'MOSPIFirstAdvanceEstimates' }),
        'MOSPI First Advance Estimates',
    );
    assert.equal(formatMethod(undefined), null);
});

test('formatMethod treats a label equal to the dcid as unlabelled', () => {
    assert.equal(
        formatMethod({ ref: 'dcAggregate/Census', label: 'dcAggregate/Census' }),
        'Census',
    );
    assert.equal(formatMethod({ ref: 'Estimated', label: 'Estimated' }), 'Estimated');
});

test('methodPicker on an unbound axis names the served method and offers every observed one', () => {
    const picker = methodPicker(specOf(methodUnbound));

    assert.ok(picker);
    assert.equal(picker.label, 'Current Price With Base Year as 2011 - 12');
    assert.deepEqual(picker.choices[0], {
        key: '',
        label: ANY_METHOD_LABEL,
        checked: true,
        binding: null,
    });
    assert.equal(picker.choices.length, 8);
    assert.ok(picker.choices.slice(1).every((choice) => !choice.checked));
    assert.deepEqual(
        picker.choices.find((choice) => choice.key === 'MOSPIProvisionalEstimates'),
        {
            key: 'MOSPIProvisionalEstimates',
            label: 'MOSPI Provisional Estimates',
            checked: false,
            binding: { state: 'value', ref: 'MOSPIProvisionalEstimates' },
        },
    );
});

test('methodPicker on a bound axis names and checks the bound method', () => {
    const picker = methodPicker(specOf(methodBound));

    assert.ok(picker);
    assert.equal(picker.label, 'MOSPI Provisional Estimates');
    assert.equal(picker.choices[0].checked, false);
    assert.deepEqual(
        picker.choices.filter((choice) => choice.checked).map((choice) => choice.key),
        ['MOSPIProvisionalEstimates'],
    );
});

test('a shared method token offers and posts only the methods every bound part offers', () => {
    const first = specOf(methodBound);
    const second = structuredClone(first);
    const dropped = 'MOSPISecondAdvanceEstimates';
    const methods = second.facet_options.find((entry: any) => entry.axis === 'measurementMethod');

    methods.options = methods.options.filter((option: any) => option.value.ref?.ref !== dropped);

    const keys = (specs: any[]) => sharedMethodPicker(specs)?.choices.map((choice) => choice.key);
    const common = keys([second])!;

    assert.ok(keys([first])!.includes(dropped), 'the premise: the first part offers it');
    assert.deepEqual(keys([first, second]), common);
    assert.deepEqual(keys([second, first]), common);
    assert.equal(common[0], '', 'Any method stays first');

    assert.equal(sharedMethodServes([first, second], { state: 'value', ref: dropped }), false);
    assert.equal(sharedMethodServes([first], { state: 'value', ref: dropped }), true);
    assert.equal(sharedMethodServes([first, second], { state: 'value', ref: common[1] }), true);
    assert.equal(sharedMethodServes([first, second], null), true);
});

test('methodPicker offers a projection beside recorded values that state no method', () => {
    const picker = methodPicker(recordedSpec());

    assert.ok(picker);
    assert.equal(picker.label, NO_METHOD_LABEL);
    assert.deepEqual(
        picker.choices.map((choice) => [choice.label, choice.checked]),
        [
            [ANY_METHOD_LABEL, true],
            ['Estimated', false],
        ],
    );
});

test('methodPicker reads Mixed methods when the series served different methods', () => {
    const spec = structuredClone(specOf(methodUnbound));
    const [series] = spec.observations.series;
    spec.observations.series.push({
        ...structuredClone(series),
        entities: [{ role: 'observationAbout', ref: 'country/NPL', label: 'Nepal' }],
        facet: { ...series.facet, measurementMethod: { ref: 'MOSPIProvisionalEstimates' } },
    });
    spec.facets.measurementMethod = { basis: 'fallback', selection: 'per_series' };

    assert.equal(methodPicker(spec)?.label, 'Mixed methods');

    spec.observations = null;
    assert.equal(methodPicker(spec)?.label, 'Mixed methods', 'resolved.facets before series');
});

/** The unbound fixture's spec as a replay serves it today: every series
 *  and `resolved.facets` read `Estimated`, and the method options are
 *  `methods`. */
const estimatedSpec = (methods: string[]): any => {
    const spec = structuredClone(specOf(methodUnbound));
    const estimated = { ref: 'Estimated', label: 'Estimated' };

    for (const series of spec.observations.series) {
        series.facet.measurementMethod = estimated;
    }
    spec.facets.measurementMethod = { basis: 'fallback', ...estimated };
    spec.facet_options = spec.facet_options.map((entry: any) =>
        entry.axis === 'measurementMethod'
            ? {
                  ...entry,
                  options: methods.map((dcid) => ({
                      value: { ref: { ref: dcid, label: dcid }, value_kind: 'enum_value' },
                  })),
              }
            : entry,
    );

    return spec;
};

/** The spec as a snapshot share hydrates it: the frozen observations dfo-apis
 *  serves replace the replay's observations (useSearchRun's
 *  hydrateDefiniteSpec). They were captured under `Census`. */
const snapshotOf = (live: any): any => {
    const frozen: SpecObservations = {
        series: [
            {
                stat_var: { ref: live.observations.series[0].stat_var.ref },
                entities: [{ role: 'observationAbout', ref: 'country/IND', label: 'India' }],
                points: [
                    { date: '2019', value: 100 },
                    { date: '2020', value: 101 },
                ],
                total_obs: 2,
                source_refs: [],
                facet: {
                    unit: { ref: 'INR', label: 'INR' },
                    measurementMethod: { ref: 'Census', label: 'Census' },
                },
            },
        ],
        total_obs: 2,
        truncated: false,
    };

    return { ...live, observations: frozen };
};

test('a snapshot names the captured method when the replay now serves another', () => {
    const live = estimatedSpec(['Census', 'Estimated']);

    assert.equal(methodPicker(live)?.label, 'Estimated');

    const snapshot = snapshotOf(live);

    assert.deepEqual(
        [...new Set(flattenRows(snapshot).map((row) => row.method))],
        ['Census'],
        'the table shows the captured method',
    );
    assert.equal(methodPicker(snapshot)?.label, 'Census');
    assert.equal(methodPicker(snapshot)?.choices[0].checked, true);
});

test('a snapshot keeps the picker when the replay serves the only method on offer', () => {
    const live = estimatedSpec(['Estimated']);

    assert.equal(methodPicker(live), null, 'the replay alone has nothing to switch to');

    const picker = methodPicker(snapshotOf(live));

    assert.ok(picker);
    assert.equal(picker.label, 'Census');
    assert.deepEqual(
        picker.choices.map((choice) => [choice.label, choice.checked]),
        [
            [ANY_METHOD_LABEL, true],
            ['Estimated', false],
        ],
    );
});

test('methodPicker is null with nothing to switch to', () => {
    const spec = structuredClone(specOf(methodUnbound));
    spec.facet_options = spec.facet_options.map((entry: any) =>
        entry.axis === 'measurementMethod'
            ? {
                  ...entry,
                  options: entry.options.filter(
                      (option: any) => option.value.ref.ref === spec.facets.measurementMethod.ref,
                  ),
              }
            : entry,
    );

    assert.equal(methodPicker(spec), null, 'unbound axis already serving the only option');

    spec.facet_options = spec.facet_options.filter(
        (entry: any) => entry.axis !== 'measurementMethod',
    );
    assert.equal(methodPicker(spec), null, 'no method options at all');
});

test('picking a method binds identity.facets.measurementMethod', () => {
    const spec = specOf(methodUnbound);
    const choice = methodPicker(spec)?.choices.find(
        (entry) => entry.key === 'MOSPIProvisionalEstimates',
    );

    assert.ok(choice);
    const edit = withFacetEdit(spec.identity as BaseIdentity, 'measurementMethod', choice.binding);

    assert.deepEqual(edit.facets, {
        measurementMethod: { state: 'value', ref: 'MOSPIProvisionalEstimates' },
    });
});

test('Any method on a bound axis drops the binding', () => {
    const spec = specOf(methodBound);
    const anyMethod = methodPicker(spec)?.choices[0];

    assert.ok(anyMethod);
    const edit = withFacetEdit(
        spec.identity as BaseIdentity,
        'measurementMethod',
        anyMethod.binding,
    );

    assert.equal(edit.facets, undefined);
});

test('sourceSlotOptions still reads only the provenance axis', () => {
    const options = sourceSlotOptions(specOf(methodUnbound));

    assert.deepEqual(
        options.map((option) => option.value.ref?.ref),
        [
            'dc/base/India_NationalAccountsStatistics',
            'dc/base/India_RBIStateDomesticProduct_AggCountry',
            'dc/base/India_RBIStateDomesticProduct_StatVarAgg_AggCountry',
        ],
    );
});

const noMethodSpec = (facets?: Record<string, unknown>): any => specOf(noMethodBody(facets));

test('normalizeResponse keeps the ref-less method option and the picker lists it last', () => {
    const spec = noMethodSpec();
    const entry = spec.facet_options.find((option: any) => option.axis === 'measurementMethod');

    assert.deepEqual(entry.options[1], { value: { value_kind: 'enum_value' } });

    const picker = methodPicker(spec);

    assert.ok(picker);
    assert.equal(picker.label, NO_METHOD_LABEL);
    assert.deepEqual(picker.choices, [
        { key: '', label: ANY_METHOD_LABEL, checked: true, binding: null },
        {
            key: 'Estimated',
            label: 'Estimated',
            checked: false,
            binding: { state: 'value', ref: 'Estimated' },
        },
        {
            key: NO_METHOD_LABEL,
            label: NO_METHOD_LABEL,
            checked: false,
            binding: { state: 'value', ref: null },
        },
    ]);
});

test('a repeated ref-less option is listed once', () => {
    const spec = noMethodSpec();

    spec.facet_options = [...spec.facet_options, LIVE_METHOD_OPTIONS];

    assert.deepEqual(
        methodPicker(spec)?.choices.map((choice) => choice.key),
        ['', 'Estimated', NO_METHOD_LABEL],
    );
});

test('picking No stated method posts a null method ref', () => {
    const spec = noMethodSpec();
    const choice = methodPicker(spec)?.choices.find((entry) => entry.label === NO_METHOD_LABEL);

    assert.ok(choice);
    const edit = withFacetEdit(spec.identity as BaseIdentity, 'measurementMethod', choice.binding);

    assert.deepEqual(edit.facets, {
        measurementMethod: { state: 'value', ref: null },
    });
    assert.match(
        JSON.stringify({ identity: edit }),
        /"measurementMethod":\{"state":"value","ref":null\}/,
        'the posted body carries ref: null',
    );
});

test('an echoed null method ref reads No stated method and checks only that choice', () => {
    const spec = noMethodSpec({ measurementMethod: { state: 'value', ref: null } });
    const picker = methodPicker(spec);

    assert.ok(picker);
    assert.equal(picker.label, NO_METHOD_LABEL);
    assert.deepEqual(
        picker.choices.filter((choice) => choice.checked).map((choice) => choice.key),
        [NO_METHOD_LABEL],
    );

    const edit = withFacetEdit(
        spec.identity as BaseIdentity,
        'measurementMethod',
        picker.choices[0].binding,
    );

    assert.equal(edit.facets, undefined, 'Any method drops the null binding');
});

test('the Method column names a row without a method beside rows with one', () => {
    const spec = noMethodSpec();
    const [series] = spec.observations.series;

    spec.observations.series.push({
        ...structuredClone(series),
        entities: [{ role: 'observationAbout', ref: 'country/NPL', label: 'Nepal' }],
        facet: { ...series.facet, measurementMethod: { ref: 'Estimated', label: 'Estimated' } },
    });

    const cells = new Set(flattenRows(spec).map(methodCellText));

    assert.deepEqual([...cells].sort(), ['Estimated', NO_METHOD_LABEL]);
});

test('sourceSlotOptions skips a provenance option with no ref', () => {
    const spec = structuredClone(specOf(methodUnbound));
    const provenance = spec.facet_options.find((entry: any) => entry.axis === 'provenance');

    provenance.options.push({ value: { value_kind: 'source' } });

    assert.equal(sourceSlotOptions(spec).length, 3);
});

test('sourceMenuRefs names the source slot only while its menu offers another source', () => {
    // Three sources publish gross value added in India; the slot is unbound.
    const spec = specOf(methodUnbound);

    assert.deepEqual(sourceMenuRefs(spec), ['source:']);

    // One source, the one the answer reads: the menu opens for its About
    // block and changes nothing.
    const lone = structuredClone(spec);
    const provenance = lone.facet_options.find((entry: any) => entry.axis === 'provenance');

    provenance.options = provenance.options.slice(0, 1);

    assert.deepEqual(sourceMenuRefs(lone), []);
    assert.deepEqual(sourceMenuRefs(null), []);
});

test('method labels read in sentence case while the posted ref keeps the dcid', () => {
    assert.equal(formatMethod({ ref: 'Estimated', label: 'estimated' }), 'Estimated');
    assert.equal(formatMethod({ ref: 'dcAggregate/census' }), 'Census');

    const spec = noMethodSpec({ measurementMethod: { state: 'value', ref: 'Estimated' } });
    const picker = methodPicker(spec);

    assert.ok(picker);
    assert.equal(picker.label, 'Estimated', 'the trigger');
    assert.deepEqual(
        picker.choices.map((choice) => choice.label),
        [ANY_METHOD_LABEL, 'Estimated', NO_METHOD_LABEL],
    );
    assert.deepEqual(picker.choices[1].binding, { state: 'value', ref: 'Estimated' });

    for (const series of spec.observations.series) {
        series.facet.measurementMethod = { ref: 'Estimated', label: 'estimated' };
    }
    assert.deepEqual([...new Set(flattenRows(spec).map(methodCellText))], ['Estimated']);
});

// `pnpm typecheck` checks this file: each @ts-expect-error fails the build
// if the types stop refusing the line under it.
test('the identity types take a null ref on measurementMethod and unit only', () => {
    const facets: Partial<IdentityFacetBinding> = {
        measurementMethod: { state: 'value', ref: null },
        unit: { state: 'value', ref: null },
        // @ts-expect-error -- every facet carries a provenance, so a null ref names nothing
        provenance: { state: 'value', ref: null },
    };
    const identity = noMethodSpec().identity as BaseIdentity;

    // @ts-expect-error -- withFacetEdit types the binding by its axis
    withFacetEdit(identity, 'provenance', { state: 'value', ref: null });

    assert.deepEqual(facets.measurementMethod, { state: 'value', ref: null });
});
