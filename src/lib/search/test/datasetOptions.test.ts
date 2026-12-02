import assert from 'node:assert/strict';
import test from 'node:test';

import { buildDatasetEntries } from '../datasetEntries.ts';
import {
    datasetOptionDetail,
    datasetOptionGroups,
    datasetOptionPost,
    noDataDatasetOptions,
    partDatasetOptions,
    sourceMenuHasChoice,
    yearsLabel,
} from '../datasetOptions.ts';
import { refineItems, refineKey } from '../refineMenu.ts';
import {
    type DatasetOption,
    type DatasetParsedEntry,
    type HydratedPart,
    knownPart,
} from '../types.ts';
import { fixtures } from './fixtures/index.ts';
import { noDataResponse } from './fixtures/no-data.ts';
import { resolution } from './fixtures/resolution.ts';
import { servedAnswer, type ServedAnswer } from './fixtures/served-answer.ts';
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

test('datasetOptionGroups gives every offering part a group, naming the part when there are several', () => {
    const offering = (index: number, variableText: string, options: DatasetOption[]) => ({
        index,
        variableText,
        part: { dataset_options: options },
    });
    const iati = option();
    const crs = option({ dataset: { ref: 'dataset/CRS', label: 'CRS' } });

    assert.deepEqual(datasetOptionGroups([offering(0, 'ODA', [iati])], 1), [
        { partIndex: 0, title: 'Other datasets', options: [iati] },
    ]);
    assert.deepEqual(
        datasetOptionGroups(
            [offering(0, 'ODA', [iati]), offering(1, 'loans', []), offering(2, 'grants', [crs])],
            3,
        ),
        [
            { partIndex: 0, title: 'Other datasets for ODA', options: [iati] },
            { partIndex: 2, title: 'Other datasets for grants', options: [crs] },
        ],
    );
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

test('Refine lists dataset options only while no source token shows', () => {
    const answer = servedAnswer(servedAid);
    const items = (plan: ServedAnswer['plan'], datasetOptions: DatasetOption[]) =>
        refineItems({
            ...answer,
            plan,
            parts: answer.parts.map((part) => ({ ...part, datasetOptions })),
            entityOptionsBySpec: {},
        }).filter((item) => item.kind === 'dataset');
    // A source token that states no binding: the part binds no source slot, and the token's
    // menu lists the options.
    const slotless = answer.plan.map((token) =>
        token.kind === 'slot' && token.axis === 'source'
            ? { ...token, binding_ref: null, states: [] }
            : token,
    );
    const tokenless = answer.plan.filter(
        (token) => !(token.kind === 'slot' && token.axis === 'source'),
    );

    // The source token's own menu lists them.
    assert.deepEqual(items(answer.plan, [option()]), []);
    assert.deepEqual(items(slotless, [option()]), []);
    assert.deepEqual(items(tokenless, []), []);

    const [item] = items(tokenless, [option()]);

    assert.equal(item.key, refineKey(0, 'dataset:'));
    assert.equal(item.kind === 'dataset' && item.options[0].dataset.ref, 'dataset/IATI');
});

/** The two-part fixture as a settled run holds it. */
const twoParts = (): HydratedPart[] =>
    resolution(fixtures['two-part-ambiguous']).parts.map((part, index) => {
        const known = knownPart(part);

        return {
            index,
            variableText: part.variable_text ?? null,
            part,
            hydratedSpec: known?.status === 'definite' ? known.spec : null,
            observationsPending: false,
            phase: 'done',
            editError: null,
        };
    });

/** A `parsed` entry restating `part` with "Congo" pinned to `dcid`. */
const restated = (part: HydratedPart, dcid: string): DatasetParsedEntry => {
    const restatement = part.part?.restatement;

    assert.ok(restatement);

    return {
        entry_kind: 'parsed',
        part: {
            ...restatement,
            entities: (restatement.entities ?? []).map((entity) =>
                entity.text === 'Congo' ? { ...entity, dcid } : entity,
            ),
        },
    };
};

/** An option for part 1 of the two-part fixture, its input built as the API builds it: every
 *  part's own entry, the option's parsed entry at part 1. */
const partOneOption = (parts: HydratedPart[]) => {
    const own = restated(parts[1], 'dataset/IATI');
    const [first] = buildDatasetEntries(parts);
    const picked = option({
        input: { kind: 'dataset_resubmit', entries: [first, own], raw_query: null },
    });

    return { own, picked };
};

test('a dataset pick with no edit in flight posts the option input and records the pick', () => {
    const parts = twoParts();
    const { own, picked } = partOneOption(parts);
    const post = datasetOptionPost({ option: picked, partIndex: 1, carried: [], parts });

    assert.deepEqual(post.entries, picked.input.entries);
    assert.deepEqual(post.overrides, [{ index: 1, entry: own }]);
});

test('a dataset pick folds an edit in flight onto the option input and keeps its own entry', () => {
    const parts = twoParts();
    const { own, picked } = partOneOption(parts);
    const edit = restated(parts[1], 'country/COG');

    // An unconfirmed edit on part 0 survives the pick.
    const across = datasetOptionPost({
        option: picked,
        partIndex: 1,
        carried: [{ index: 0, entry: edit }],
        parts,
    });

    assert.deepEqual(across.entries, [edit, own]);

    // An unconfirmed edit on the picked part gives way to the pick.
    const same = datasetOptionPost({
        option: picked,
        partIndex: 1,
        carried: [{ index: 1, entry: edit }],
        parts,
    });

    assert.deepEqual(same.entries[1], own);
});

test('an edit that supersedes a dataset pick in flight keeps the pick', () => {
    const parts = twoParts();
    const { own, picked } = partOneOption(parts);
    const post = datasetOptionPost({ option: picked, partIndex: 1, carried: [], parts });
    const edit = restated(parts[1], 'country/COG');

    // useSearchRun's runDatasetEdit folds its edit onto the overrides in flight.
    const entries = buildDatasetEntries(parts, [...post.overrides, { index: 0, entry: edit }]);

    assert.deepEqual(entries, [edit, own]);
});
