import assert from 'node:assert/strict';
import test from 'node:test';

import { buildDatasetEntries } from '../datasetEntries.ts';
import { datasetOptionDetail } from '../datasetOptions.ts';
import { refineItems, refineKey } from '../refineMenu.ts';
import { restorePlaceholderParts } from '../searchClient.ts';
import {
    applyPartSources,
    isPickable,
    noDataSourceRows,
    listsSources,
    partSourceRows,
    sourceCaveatLabel,
    sourceDetail,
    sourceReasonLabel,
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
    SOURCE_GREY_REASONS,
} from '../types.ts';
import { fixtures } from './fixtures/index.ts';
import { noDataResponse } from './fixtures/no-data.ts';
import { ownEntry, withOwnEntry } from './fixtures/partEntry.ts';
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
    const offered = kenya[2];
    const detail = sourceDetail(offered);

    assert.ok(detail.includes(offered.measure_label ?? ''));
    assert.ok(detail.includes('2022–2024'));
    assert.ok(detail.includes(sourceCaveatLabel('overlapping_reporters') ?? 'missing'));
    // An unnamed caveat adds nothing.
    assert.equal(sourceCaveatLabel('unnamed_code'), null);
    assert.equal(detail, sourceDetail({ ...offered, caveats: ['overlapping_reporters'] }));
    // The mark is the only difference a differing measure makes.
    assert.notEqual(detail, sourceDetail({ ...offered, measure_differs: false }));
    assert.equal(sourceDetail(kenya[1]).includes('2024'), true);
    // A withdrawn dataset's row comes without years and series, and leaves no gap for them.
    const emptied = { ...offered, years: undefined, series: undefined };

    assert.equal(sourceDetail(emptied), detail.replace(' · 2022–2024', ''));
    assert.equal(
        sourceDetail({ ...emptied, years: null, measure_differs: false, caveats: [] }),
        offered.measure_label,
    );
    assert.equal(isPickable(partSourceRows({ sources: [emptied] })[0]), true);
    // A greyed row says why; an unnamed reason reads as the general case.
    assert.equal(sourceDetail(kenya[0]), sourceReasonLabel('no_data'));
    assert.equal(sourceDetail({ ...kenya[0], reason: 'a_new_reason' }), sourceReasonLabel(null));
    assert.notEqual(sourceReasonLabel('no_data'), sourceReasonLabel(null));
    const labels = SOURCE_GREY_REASONS.map(sourceReasonLabel);
    assert.equal(new Set(labels).size, SOURCE_GREY_REASONS.length);
    assert.ok(labels.every((label) => label !== sourceReasonLabel(null)));
    assert.equal(sourceReasonLabel('toString'), sourceReasonLabel(null));
});

test('the default row leads the list and is picked like any offered row', () => {
    const back = {
        key: 'default',
        label: 'Default source',
        kind: 'default' as const,
        current: false,
        status: 'offered' as const,
        measure_differs: false,
        request,
    };
    const rows = partSourceRows({ sources: [...kenya, back] });

    assert.equal(rows[0].key, 'default');
    assert.equal(isPickable(rows[0]), true);
    assert.equal(rows.length, 4);
});

test('a part with no sources field reads its dataset_options as offered rows', () => {
    const [row] = partSourceRows({ dataset_options: [legacy()] });

    assert.deepEqual(row, {
        key: 'dataset/IATI',
        label: 'IATI',
        current: false,
        status: 'offered',
        detail: datasetOptionDetail(legacy()),
        request,
        foldsEdits: true,
    });
    // `sources` wins when both are present.
    assert.equal(partSourceRows({ sources: kenya, dataset_options: [legacy()] }).length, 3);
    assert.deepEqual(partSourceRows({}), []);
});

test('only a dataset_options row folds an in-flight edit onto its request', () => {
    const [sourcesRow] = partSourceRows({ sources: kenya }).filter(isPickable);
    const [optionRow] = partSourceRows({ dataset_options: [legacy()] });

    assert.equal(sourcesRow.foldsEdits, false);
    assert.equal(optionRow.foldsEdits, true);
});

const allGreyed: PartSource[] = [
    { ...kenya[0], key: 'provenance/A', reason: 'facet_not_available' },
    { ...kenya[0], key: 'provenance/B', reason: 'measure_not_published' },
];

test('a part lists its sources whenever the list is non-empty, greyed rows included', () => {
    assert.equal(listsSources({ sources: kenya }), true);
    // An all-greyed list lists, with or without facet options (dataset_options) beside it.
    assert.equal(listsSources({ sources: allGreyed }), true);
    assert.equal(listsSources({ sources: allGreyed, dataset_options: [legacy()] }), true);
    assert.equal(listsSources({ dataset_options: [legacy()] }), false);
    assert.equal(listsSources({}), false);
    assert.equal(listsSources(null), false);
});

test('a multi-part answer whose rows are all greyed still opens its shared source menu', () => {
    const parts = [
        { index: 0, variableText: 'ODA', part: { sources: allGreyed } },
        { index: 1, variableText: 'GNI', part: { sources: allGreyed } },
    ];
    const groups = sourceRowGroups(parts, 2);

    assert.equal(
        parts.some((part) => listsSources(part.part)),
        true,
    );
    assert.equal(
        groups.some((group) => sourceMenuHasChoice(0, group.rows)),
        true,
    );
    assert.equal(
        groups.some((group) => group.rows.some(isPickable)),
        false,
    );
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
    const [single] = sourceRowGroups([listing(0, 'ODA', { sources: kenya })], 1);

    assert.equal(single.title.includes('ODA'), false);

    const several = sourceRowGroups(
        [
            listing(0, 'ODA', { sources: kenya }),
            listing(1, 'loans', {}),
            listing(2, 'grants', legacyPart),
        ],
        3,
    );

    assert.deepEqual(
        several.map((group) => group.partIndex),
        [0, 2],
    );
    assert.ok(several[0].title.includes('ODA'));
    assert.ok(several[1].title.includes('grants'));
});

test('a no_data part lists its offered sources as cards, from sources or dataset_options', () => {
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

/** The single-part aid answer with `list` as its part's sources, and the part's spec_id. */
const aidWith = (list: PartSource[]) => {
    const body = JSON.parse(JSON.stringify(servedAid));

    body.parts[0].sources = list;

    const response = resolution(body);
    const part = knownPart(response.parts[0]);

    assert.equal(part?.status, 'definite');

    return { response, specId: part?.status === 'definite' ? part.spec.spec_id : '' };
};

test('the provenance event replaces the sources of the definite part answering with its spec_id', () => {
    const { response, specId } = aidWith([kenya[1]]);
    const next = applyPartSources(response, specId, [{ part_index: 0, sources: kenya }]);

    assert.equal(next.parts[0].sources, kenya);
    assert.equal(response.parts[0].sources?.length, 1);
    assert.equal(applyPartSources(response, specId, []), response);
    assert.equal(
        applyPartSources(response, specId, [{ part_index: 9, sources: kenya }]).parts[0].sources
            ?.length,
        1,
    );
});

test('an event from a superseded answer changes no part', () => {
    const { response } = aidWith([kenya[1]]);
    // A spec_id the first search's answer carried, naming a part index this answer holds.
    const stale = applyPartSources(response, 'spec_of_the_first_search', [
        { part_index: 0, sources: kenya },
    ]);

    assert.deepEqual(stale.parts[0].sources, [kenya[1]]);
});

test('a restored placeholder part takes the fresh response source menu and drops the old one', () => {
    const body = JSON.parse(JSON.stringify(fixtures['two-part-ambiguous']));

    body.parts[1].sources = [kenya[1]];
    body.parts[1].dataset_options = [legacy()];

    const prior = resolution(body).parts;
    const fresh = JSON.parse(JSON.stringify(fixtures['two-part-ambiguous']));

    fresh.parts[1].warnings = [{ code: 'part_restated', message: 'restated' }];
    fresh.parts[1].sources = [kenya[2]];

    const restored = restorePlaceholderParts(resolution(fresh), prior, prior.length);

    assert.deepEqual(restored.parts[1].sources, [kenya[2]]);
    assert.deepEqual(restored.parts[1].dataset_options ?? [], []);

    fresh.parts[1].sources = undefined;

    const emptied = restorePlaceholderParts(resolution(fresh), prior, prior.length).parts[1];

    assert.equal(emptied.sources, undefined);
    assert.deepEqual(partSourceRows(emptied), []);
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
            part: withOwnEntry(part),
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
    const first = ownEntry(parts[0].part!)!;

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
