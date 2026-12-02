import assert from 'node:assert/strict';
import test from 'node:test';

import { buildDatasetEntries } from '../datasetEntries.ts';
import { refineItems, refineKey } from '../refineMenu.ts';
import {
    applyPartSources,
    isPickable,
    noDataSourceRows,
    partSourceRows,
    postInFlight,
    sourceDetail,
    sourceMenuHasChoice,
    sourcePost,
    sourceRowGroups,
} from '../sources.ts';
import {
    type DatasetOption,
    type DatasetParsedEntry,
    type HydratedPart,
    knownPart,
    type PartSource,
} from '../types.ts';
import { fixtures } from './fixtures/index.ts';
import { noDataResponse } from './fixtures/no-data.ts';
import { resolution } from './fixtures/resolution.ts';
import { servedAnswer, type ServedAnswer } from './fixtures/served-answer.ts';
import { servedAid } from './fixtures/served-options.ts';

const request = {
    kind: 'dataset_resubmit' as const,
    entries: [],
    raw_query: 'ODA to Kenya in 2024',
};

/** The rows the API served for "ODA to Kenya" (2024), requests shortened. */
const kenya: PartSource[] = [
    {
        key: 'provenance/OECDCreditorReportingSystem',
        label: 'OECD Creditor Reporting System (CRS)',
        kind: 'equivalent',
        current: false,
        status: 'greyed',
        reason: 'no_data',
        measure_differs: false,
    },
    {
        key: 'provenance/OECDDAC2A',
        label: 'OECD DAC2a',
        kind: 'equivalent',
        current: true,
        status: 'offered',
        measure_label: 'net disbursements (bilateral flows)',
        measure_differs: false,
        years: { first: 2024, last: 2024 },
        series: 2,
    },
    {
        key: 'dataset/InternationalAidTransparencyInitiative',
        label: 'IATI',
        kind: 'equivalent',
        current: false,
        status: 'offered',
        measure_label: 'disbursements',
        measure_differs: true,
        years: { first: 2022, last: 2024 },
        series: 1,
        caveats: ['overlapping_reporters', 'unnamed_code'],
        request,
    },
];

const legacy = (over: Partial<DatasetOption> = {}): DatasetOption => ({
    dataset: { ref: 'dataset/IATI', label: 'IATI' },
    measure_label: 'ODA disbursements',
    measure_differs: false,
    years: [2022],
    input: request,
    ...over,
});

test('rows come from sources: the current row, a greyed row with its reason, an offered row with its request', () => {
    const rows = partSourceRows({ sources: kenya });

    assert.deepEqual(
        rows.map((row) => [row.key, row.current, row.status, isPickable(row)]),
        [
            ['provenance/OECDCreditorReportingSystem', false, 'greyed', false],
            ['provenance/OECDDAC2A', true, 'offered', false],
            ['dataset/InternationalAidTransparencyInitiative', false, 'offered', true],
        ],
    );
    assert.equal(rows[2].request, request);
});

test('a row names its measure, marks a different one, and lists years and known caveats', () => {
    assert.equal(sourceDetail(kenya[1]), 'net disbursements (bilateral flows) · 2024');
    assert.equal(
        sourceDetail(kenya[2]),
        'disbursements (a different measure) · 2022–2024 · reporters overlap',
    );
    assert.equal(sourceDetail(kenya[0]), 'No data for this question');
    assert.equal(
        sourceDetail({ ...kenya[0], reason: 'a_new_reason' }),
        'Cannot answer this question',
    );
});

test('a part with no sources field reads its dataset_options as offered rows', () => {
    const [row] = partSourceRows({ dataset_options: [legacy()] });

    assert.deepEqual(row, {
        key: 'dataset/IATI',
        label: 'IATI',
        current: false,
        status: 'offered',
        detail: 'ODA disbursements · 2022',
        request,
        foldsEdits: true,
    });
    // `sources` wins when both are present.
    assert.equal(partSourceRows({ sources: kenya, dataset_options: [legacy()] }).length, 3);
    assert.deepEqual(partSourceRows({}), []);
});

test('a sources row posts as sent, so its pick waits for a post in flight; an option row folds', () => {
    const [sourcesRow] = partSourceRows({ sources: kenya }).filter(isPickable);
    const [optionRow] = partSourceRows({ dataset_options: [legacy()] });

    assert.equal(sourcesRow.foldsEdits, false);
    assert.equal(optionRow.foldsEdits, true);
    assert.equal(postInFlight([{ phase: 'done' }, { phase: 'loading' }]), true);
    assert.equal(postInFlight([{ phase: 'done' }, { phase: 'error' }]), false);
});

test('sourceMenuHasChoice opens for a row other than the answer own', () => {
    const [grey, current] = partSourceRows({ sources: kenya });

    assert.equal(sourceMenuHasChoice(0, []), false);
    assert.equal(sourceMenuHasChoice(1, []), true);
    assert.equal(sourceMenuHasChoice(0, [current]), false);
    assert.equal(sourceMenuHasChoice(0, [current, grey]), true);
});

test('sourceRowGroups gives every listing part a group, naming the part when there are several', () => {
    const listing = (index: number, variableText: string, part: object) => ({
        index,
        variableText,
        part,
    });
    const legacyPart = { dataset_options: [legacy()] };

    assert.deepEqual(
        sourceRowGroups([listing(0, 'ODA', { sources: kenya })], 1).map((g) => g.title),
        ['Datasets'],
    );
    assert.deepEqual(
        sourceRowGroups([listing(0, 'ODA', legacyPart)], 1).map((g) => g.title),
        ['Other datasets'],
    );
    assert.deepEqual(
        sourceRowGroups(
            [
                listing(0, 'ODA', { sources: kenya }),
                listing(1, 'loans', {}),
                listing(2, 'grants', legacyPart),
            ],
            3,
        ).map((g) => [g.partIndex, g.title]),
        [
            [0, 'Datasets for ODA'],
            [2, 'Datasets for grants'],
        ],
    );
});

test('a no_data part lists its offered sources as cards, from sources or the earlier shape', () => {
    const noData = (extra: object) => {
        const body = JSON.parse(JSON.stringify(noDataResponse('no_observations', null, {})));

        Object.assign(body.parts[0], extra);
        return resolution(body).parts[0];
    };

    assert.deepEqual(
        noDataSourceRows(noData({ sources: kenya })).map((row) => row.key),
        ['dataset/InternationalAidTransparencyInitiative'],
    );
    assert.deepEqual(
        noDataSourceRows(noData({ dataset_options: [legacy()] })).map((row) => row.key),
        ['dataset/IATI'],
    );
    assert.deepEqual(noDataSourceRows(noData({})), []);
    assert.deepEqual(noDataSourceRows(null), []);

    // A definite part's rows belong to its source menu, so its block shows none.
    const body = JSON.parse(JSON.stringify(servedAid));

    body.parts[0].sources = kenya;
    assert.deepEqual(noDataSourceRows(resolution(body).parts[0]), []);
});

test('the provenance event replaces the sources of the part at each part_index, as sent', () => {
    const body = JSON.parse(JSON.stringify(fixtures['two-part-ambiguous']));

    body.parts[0].sources = [kenya[1]];
    body.parts[1].sources = [kenya[2]];

    const response = resolution(body);
    const next = applyPartSources(response, [{ part_index: 1, sources: kenya }]);

    assert.deepEqual(next.parts[0].sources, [kenya[1]]);
    assert.equal(next.parts[1].sources, kenya);
    assert.equal(response.parts[1].sources?.length, 1);
    assert.equal(applyPartSources(response, []), response);
    assert.equal(applyPartSources(response, [{ part_index: 9, sources: kenya }]).parts.length, 2);
});

test('Refine lists source rows only while no source token shows', () => {
    const answer = servedAnswer(servedAid);
    const items = (plan: ServedAnswer['plan'], sourceRows: ReturnType<typeof partSourceRows>) =>
        refineItems({
            ...answer,
            plan,
            parts: answer.parts.map((part) => ({ ...part, sourceRows })),
            entityOptionsBySpec: {},
        }).filter((item) => item.kind === 'dataset');
    // A source token that states no binding: the part binds no source slot, and the token's
    // menu lists the rows.
    const slotless = answer.plan.map((token) =>
        token.kind === 'slot' && token.axis === 'source'
            ? { ...token, binding_ref: null, states: [] }
            : token,
    );
    const tokenless = answer.plan.filter(
        (token) => !(token.kind === 'slot' && token.axis === 'source'),
    );
    const rows = partSourceRows({ sources: kenya });

    // The source token's own menu lists them.
    assert.deepEqual(items(answer.plan, rows), []);
    assert.deepEqual(items(slotless, rows), []);
    assert.deepEqual(items(tokenless, []), []);
    // A list holding only the answer's own row offers nothing.
    assert.deepEqual(items(tokenless, [rows[1]]), []);

    const [item] = items(tokenless, rows);

    assert.equal(item.key, refineKey(0, 'dataset:'));
    assert.equal(item.kind === 'dataset' && item.rows[2].key, kenya[2].key);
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

/** A request for part 1 of the two-part fixture, built as the API builds it: every part's own
 *  entry, the row's parsed entry at part 1. */
const partOneRequest = (parts: HydratedPart[]) => {
    const own = restated(parts[1], 'dataset/IATI');
    const [first] = buildDatasetEntries(parts);

    return {
        own,
        picked: { kind: 'dataset_resubmit' as const, entries: [first, own], raw_query: null },
    };
};

test('a source pick with no edit in flight posts the request and records the pick', () => {
    const parts = twoParts();
    const { own, picked } = partOneRequest(parts);
    const post = sourcePost({ request: picked, partIndex: 1, carried: [], parts });

    assert.deepEqual(post.entries, picked.entries);
    assert.deepEqual(post.overrides, [{ index: 1, entry: own }]);
});

test('a source pick folds an edit in flight onto the request and keeps its own entry', () => {
    const parts = twoParts();
    const { own, picked } = partOneRequest(parts);
    const edit = restated(parts[1], 'country/COG');

    // An unconfirmed edit on part 0 survives the pick.
    const across = sourcePost({
        request: picked,
        partIndex: 1,
        carried: [{ index: 0, entry: edit }],
        parts,
    });

    assert.deepEqual(across.entries, [edit, own]);

    // An unconfirmed edit on the picked part gives way to the pick.
    const same = sourcePost({
        request: picked,
        partIndex: 1,
        carried: [{ index: 1, entry: edit }],
        parts,
    });

    assert.deepEqual(same.entries[1], own);
});

test('an edit that supersedes a source pick in flight keeps the pick', () => {
    const parts = twoParts();
    const { own, picked } = partOneRequest(parts);
    const post = sourcePost({ request: picked, partIndex: 1, carried: [], parts });
    const edit = restated(parts[1], 'country/COG');

    // useSearchRun's runDatasetEdit folds its edit onto the overrides in flight.
    const entries = buildDatasetEntries(parts, [...post.overrides, { index: 0, entry: edit }]);

    assert.deepEqual(entries, [edit, own]);
});
