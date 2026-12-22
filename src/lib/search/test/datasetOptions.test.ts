import assert from 'node:assert/strict';
import test from 'node:test';

import {
    datasetOptionDetail,
    noDataDatasetOptions,
    partDatasetOptions,
    yearsLabel,
} from '../datasetOptions.ts';
import type { DatasetOption } from '../types.ts';
import { noDataResponse } from './fixtures/no-data.ts';
import { resolution } from './fixtures/resolution.ts';
import { servedAid } from './fixtures/served-options.ts';

const option = (over: Partial<DatasetOption> = {}): DatasetOption => ({
    dataset: { ref: 'dataset/IATI', label: 'IATI' },
    measure_label: 'ODA disbursements',
    measure_differs: false,
    years: [2022],
    input: { kind: 'dataset_resubmit', entries: [], raw_query: 'ODA to Kenya in 2022' },
    ...over,
});

test('yearsLabel writes a single year, a run, and gapped runs', () => {
    assert.equal(yearsLabel([2022]), '2022');
    assert.equal(yearsLabel([2023, 2021, 2022]), '2021–2023');
    assert.equal(yearsLabel([2019, 2021, 2022, 2022, 2024]), '2019, 2021–2022, 2024');
    assert.equal(yearsLabel([]), '');
});

test('datasetOptionDetail joins the measure and the years, and drops an empty half', () => {
    assert.equal(datasetOptionDetail(option()), 'ODA disbursements · 2022');
    assert.equal(
        datasetOptionDetail(option({ years: [2021, 2022, 2023] })),
        'ODA disbursements · 2021–2023',
    );
    assert.equal(datasetOptionDetail(option({ years: [] })), 'ODA disbursements');
});

test('datasetOptionDetail marks a measure that differs from the answer', () => {
    assert.equal(
        datasetOptionDetail(option({ measure_differs: true })),
        'ODA disbursements (a different measure) · 2022',
    );
    assert.equal(
        datasetOptionDetail(option({ measure_differs: true, measure_label: '', years: [] })),
        '(a different measure)',
    );
});

test('dataset_options survives normalisation and an absent list reads as none', () => {
    const body = JSON.parse(JSON.stringify(servedAid));
    const without = resolution(body);

    assert.deepEqual(partDatasetOptions(without.parts[0]), []);

    body.parts[0].dataset_options = [option()];

    const withOptions = resolution(body);

    assert.deepEqual(partDatasetOptions(withOptions.parts[0]), [option()]);
});

test('a no_data part shows the dataset options it carries, and none when the list is empty or absent', () => {
    const noData = (datasetOptions?: DatasetOption[] | null) => {
        const body = JSON.parse(JSON.stringify(noDataResponse('no_observations', null, {})));

        if (datasetOptions !== undefined) body.parts[0].dataset_options = datasetOptions;
        return resolution(body).parts[0];
    };

    assert.deepEqual(noDataDatasetOptions(noData([option()])), [option()]);
    assert.deepEqual(noDataDatasetOptions(noData()), []);
    assert.deepEqual(noDataDatasetOptions(noData(null)), []);
    assert.deepEqual(noDataDatasetOptions(noData([])), []);
    assert.deepEqual(noDataDatasetOptions(null), []);

    // A definite part's options belong to its source menu, so its block shows none.
    const body = JSON.parse(JSON.stringify(servedAid));

    body.parts[0].dataset_options = [option()];
    assert.deepEqual(noDataDatasetOptions(resolution(body).parts[0]), []);
});
