import assert from 'node:assert/strict';
import test from 'node:test';

import { buildPageProblems, datasetIdOf, problems } from './check-data-rules.mts';

const provenance = {
    sdk: 'development-finance==0.4.2',
    query: 'demo pinned reads',
    retrieved: '2026-11-19T09:30:00.000Z',
};
// hiv-financing's plhiv read, whose id DFO gave.
const aid = {
    dataset: 'spec_0913f3ca517c3338a0473cccb89a7857',
    definition: {
        window: { from: 2015, kind: 'range', to: 2024 },
        identity_version: 2,
        family: '@undata/unaids/SERIES-PLWH|value|measuredValue||',
        shape: {
            measure: 'value',
            population_type: 'undata/unaids/SERIES-PLWH',
            stat_type: 'measuredValue',
        },
    },
};
const derived = { identity_version: 2, inputs: { aid: aid.dataset }, steps: [] };
const total = { dataset: datasetIdOf(derived), definition: derived };
const codes = (found: { code: string }[]) => found.map((item) => item.code);

test('a plain envelope passes under any file name', () => {
    assert.deepEqual(problems({ provenance, data: [] }, 'series.json'), []);
});

test('envelope fields each fail with their own code', () => {
    assert.deepEqual(codes(problems(null)), ['not_object']);
    assert.deepEqual(codes(problems({ provenance })), ['no_data']);
    assert.deepEqual(codes(problems({ data: [] })), ['no_provenance']);
    assert.deepEqual(
        codes(problems({ provenance: { sdk: 'x', query: ' ', retrieved: 'today' }, data: [] })),
        ['sdk_invalid', 'query_invalid', 'retrieved_invalid'],
    );
});

test('refs.json passes with each dataset, its definition and the inputs it names', () => {
    assert.deepEqual(problems({ provenance, data: { aid, total } }, 'refs.json'), []);
});

for (const [label, data, expected] of [
    ['an id of another kind', { aid: { ...aid, dataset: 'ops_1' } }, ['dataset_invalid']],
    [
        'an identity version 1 definition',
        { aid: { ...aid, definition: {} } },
        ['definition_invalid'],
    ],
    ['a bare value', { aid: 'x' }, ['dataset_invalid', 'definition_invalid']],
    [
        'a definition edited under its old id',
        { aid: { ...aid, definition: { ...aid.definition, window: { from: 2016 } } } },
        ['dataset_mismatch'],
    ],
    ['an input the file leaves out', { total }, ['input_missing']],
] as const) {
    test(`refs.json fails ${label}`, () => {
        assert.deepEqual(codes(problems({ provenance, data }, 'refs.json')), expected);
    });
}

test('refs.json fails an empty or non-object data', () => {
    assert.deepEqual(codes(problems({ provenance, data: {} }, 'refs.json')), ['data_not_map']);
    assert.deepEqual(codes(problems({ provenance, data: [] }, 'refs.json')), ['data_not_map']);
});

test('refs.json still needs the envelope provenance', () => {
    const found = problems(
        { provenance: { ...provenance, retrieved: 'today' }, data: { aid } },
        'refs.json',
    );

    assert.deepEqual(codes(found), ['retrieved_invalid']);
});

test('a page that reads DFO at build time commits its refs.json and outside data only', () => {
    const outside = (value: unknown) => ({
        provenance: { ...provenance, outside: value },
        data: {},
    });

    assert.deepEqual(codes(buildPageProblems('refs.json', {})), []);
    assert.deepEqual(codes(buildPageProblems('weo.json', outside(['IMF WEO, October 2026']))), []);

    for (const value of [undefined, [], [''], ['IMF WEO', 3], 'IMF WEO', true]) {
        assert.deepEqual(codes(buildPageProblems('counts.json', outside(value))), [
            'build_page_not_outside',
        ]);
    }

    assert.deepEqual(codes(buildPageProblems('counts.json', { provenance, data: {} })), [
        'build_page_not_outside',
    ]);
    assert.deepEqual(codes(buildPageProblems('counts.json', null)), ['build_page_not_outside']);
});
