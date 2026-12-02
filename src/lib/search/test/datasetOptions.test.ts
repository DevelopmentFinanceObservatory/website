import assert from 'node:assert/strict';
import test from 'node:test';

import {
    datasetOptionDetail,
    partDatasetOptions,
    sourceMenuHasChoice,
    yearsLabel,
} from '../datasetOptions.ts';
import { refineItems, refineKey } from '../refineMenu.ts';
import type { DatasetOption } from '../types.ts';
import { resolution } from './fixtures/resolution.ts';
import { servedAnswer, type ServedAnswer } from './fixtures/served-answer.ts';
import { servedAid } from './fixtures/served-options.ts';

const option = (over: Partial<DatasetOption> = {}): DatasetOption => ({
    dataset: { ref: 'dataset/IATI', label: 'IATI' },
    measure_label: 'ODA disbursements',
    measure_differs: true,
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

test('sourceMenuHasChoice opens a menu with no source options when a dataset is offered', () => {
    assert.equal(sourceMenuHasChoice(0, []), false);
    assert.equal(sourceMenuHasChoice(1, []), true);
    assert.equal(sourceMenuHasChoice(0, [option()]), true);
});

test('dataset_options survives normalisation and an absent list reads as none', () => {
    const body = JSON.parse(JSON.stringify(servedAid));
    const without = resolution(body);

    assert.deepEqual(partDatasetOptions(without.parts[0]), []);

    body.parts[0].dataset_options = [option()];

    const withOptions = resolution(body);

    assert.deepEqual(partDatasetOptions(withOptions.parts[0]), [option()]);
});

test('Refine lists dataset options only while no token states the source', () => {
    const answer = servedAnswer(servedAid);
    const items = (plan: ServedAnswer['plan'], datasetOptions: DatasetOption[]) =>
        refineItems({
            ...answer,
            plan,
            parts: answer.parts.map((part) => ({ ...part, datasetOptions })),
            entityOptionsBySpec: {},
        }).filter((item) => item.kind === 'dataset');
    const unstated = answer.plan.map((token) => ({
        ...token,
        states: token.states?.filter((ref) => ref !== 'source:'),
    }));

    // The source token's own menu lists them.
    assert.deepEqual(items(answer.plan, [option()]), []);
    assert.deepEqual(items(unstated, []), []);

    const [item] = items(unstated, [option()]);

    assert.equal(item.key, refineKey(0, 'dataset:'));
    assert.equal(item.kind === 'dataset' && item.options[0].dataset.ref, 'dataset/IATI');
});
