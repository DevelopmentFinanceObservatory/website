/**
 * The v2 view over every generated v2 fixture, in two tiers.
 *
 * Tier 1: each surface builds for every part, and every action it offers
 * fits the contract (a dataset id as `SpecId`, an edit as `Edit`, an ask as
 * `AnswerRequest`).
 *
 * Tier 2: for each recorded fixture part, the keys each of the four
 * surfaces apis's `equality.json` names for this site offers in v2, read
 * from the functions that render it, against the keys the v1 view offers for
 * the v1 envelope the manifest names:
 *
 * - measure_menu: `measure:<dataset id>` of measureMenu's other measures
 * - also_available: `related:<dataset id>` of alsoAvailable's related
 *   measures
 * - no_data_callout: `refusal:<code>`, then `nearest:<id>` and
 *   `alternate:<id>` of noDataCallout's readings
 * - why_panel: `node:<dcid>` of whyRows' named nodes, `assumption:<code>`
 *   and `departure:<code>` of its lines, and `source:<node>` of the source
 *   options scopeOptions lists
 *
 * Every key one side offers and the other does not must be one
 * `equality.json`'s `may_differ` licenses for that fixture, part, surface
 * and side. Hand-written fixtures (`recorded: false` in the manifest) are
 * not judged.
 */
/* eslint-disable @typescript-eslint/no-explicit-any -- the v1 side reads the flat spec shape normalizeResponse returns, as v1 view.ts does */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';

import { measureAlternatives, relatedMeasures } from '../../measureMenu.ts';
import { normalizeResponse } from '../../searchClient.ts';
import { partSourceRows } from '../../sources.ts';
import { datasetRef } from '../../../test/contractBodies.ts';
import type { Answer, AnswerRequest, Edit, OptionEdit, Part, Refusal, Warning } from '../types.ts';
import {
    alsoAvailable,
    answerCallout,
    calloutChoices,
    candidateCards,
    editKindOf,
    emptyFilterNote,
    looseMatch,
    measureMenu,
    noDataCallout,
    offersUnitScope,
    pickerClearAction,
    pickerCurrent,
    pickerOptions,
    partTotal,
    previewTable,
    previewView,
    datasetScope,
    scopeOptions,
    sentenceBlocks,
    whyRows,
    type Callout,
    type ViewAction,
    type ViewEntry,
} from '../view.ts';
import { warningText } from '../warnings.ts';
import { datasetRequest } from '../run.ts';
import { generatedAnswers } from './fixtureTypes.ts';
import { assertSchema } from './runFixtures.ts';

const HERE = path.dirname(new URL(import.meta.url).pathname);
const REPO_ROOT = path.resolve(HERE, '../../../../..');

const manifest = JSON.parse(
    readFileSync(path.join(HERE, 'fixtures', 'generated', 'manifest.json'), 'utf8'),
) as {
    rows: { source: string; pointer: string; status: string; v2?: string; recorded?: boolean }[];
};

type Licence = { v1_only: Record<string, string>; v2_only: Record<string, string> };

const equality = JSON.parse(
    readFileSync(path.join(HERE, 'fixtures', 'generated', 'equality.json'), 'utf8'),
) as {
    format: number;
    consumer: string;
    entries: Record<string, string>;
    may_differ: Record<string, Partial<Record<string, Licence>>[]>;
};

const answers = generatedAnswers as Record<string, Answer>;

// ---------------------------------------------------------------------------
// Tier 1
// ---------------------------------------------------------------------------

const assertAction = (action: ViewAction | null, where: string) => {
    if (!action) return;

    try {
        if (action.kind === 'dataset') assertSchema('SpecId', action.dataset);
        if (action.kind === 'edit') assertSchema('Edit', action.edit);
        if (action.kind === 'ask') assertSchema('AnswerRequest', action.request);
    } catch (error) {
        throw new Error(`${where}: ${(error as Error).message}`, { cause: error });
    }
};

const calloutActions = (callout: Callout | null): ViewAction[] =>
    callout ? [...callout.changes, ...callout.readings, ...callout.next].map((e) => e.action) : [];

const partActions = (part: Part): ViewAction[] => {
    const menu = measureMenu(part);

    return [
        ...[...menu.measures, ...menu.related, ...menu.nearest].map((entry) => entry.action),
        ...alsoAvailable(part).map((entry) => entry.action),
        ...scopeOptions(part).flatMap(({ options }) => options.map((option) => option.action)),
        ...calloutActions(noDataCallout(part)),
        ...whyRows(part).map((line) => line.action),
        ...(candidateCards(part)?.cards ?? []).map((card) => card.action),
    ].filter((action): action is ViewAction => action !== null);
};

test('every generated fixture builds every surface, and every action fits the contract', () => {
    let actions = 0;

    for (const [name, answer] of Object.entries(answers)) {
        calloutActions(answerCallout(answer)).forEach((action) => {
            assertAction(action, `${name} answer`);
            actions += 1;
        });

        for (const part of answer.parts) {
            looseMatch(part);
            previewView(part.preview);

            for (const action of partActions(part)) {
                assertAction(action, `${name} part ${part.index}`);
                actions += 1;
            }
        }
    }

    assert.ok(Object.keys(answers).length > 0);
    assert.ok(actions > 0, 'no fixture offers an action');
});

test('a part with no alternatives builds empty surfaces', () => {
    const part: Part = {
        index: 0,
        status: 'definite',
        dataset: datasetRef('spec_x'),
        sentence: 's',
    };

    assert.deepEqual(measureMenu(part), {
        measures: [],
        related: [],
        relatedTitle: null,
        nearest: [],
        truncated: false,
    });
    assert.deepEqual(alsoAvailable(part), []);
    assert.deepEqual(scopeOptions(part), []);
    assert.equal(noDataCallout(part), null);
    assert.equal(candidateCards(part), null);
    assert.equal(looseMatch(part), null);
});

test('a withdrawn reading is marked on its own card, and the part lists no line for it', () => {
    const gone: Warning = {
        code: 'observations_withdrawn',
        severity: 'warn',
        dataset: datasetRef('spec_gone'),
    };
    const part: Extract<Part, { status: 'candidates' }> = {
        index: 0,
        status: 'candidates',
        candidates: [
            { dataset: datasetRef('spec_gone'), warnings: [gone] },
            { dataset: datasetRef('spec_kept') },
        ],
        candidates_total: 2,
        warnings: [gone],
    };

    // The reading's own warning is enough: the part may repeat it or not.
    for (const answer of [part, { ...part, warnings: undefined }]) {
        assert.deepEqual(
            candidateCards(answer)?.cards.map(({ label, withdrawn }) => [label, withdrawn]),
            [
                ['spec_gone', true],
                ['spec_kept', false],
            ],
        );
        assert.deepEqual(whyRows(answer), []);
    }
    // With no card marked, the part's own line stays.
    assert.equal(whyRows({ ...part, candidates: [part.candidates[1]!] }).length, 1);

    // One check covers every reading, so its failure is said once, wherever it stands.
    const failed = (id: string): Warning => ({
        code: 'withdrawal_check_failed',
        severity: 'warn',
        dataset: datasetRef(id),
    });

    const both = [failed('spec_gone'), failed('spec_kept')];
    const unchecked = both.map((warning) => ({ dataset: warning.dataset!, warnings: [warning] }));

    for (const answer of [
        { ...part, warnings: both },
        { ...part, warnings: both, candidates: unchecked },
        { ...part, warnings: undefined, candidates: unchecked },
    ]) {
        assert.deepEqual(
            whyRows(answer).map(({ code }) => code),
            ['withdrawal_check_failed'],
        );
    }
});

test('scope options group by axis, and only an inactive option with an edit is offered', () => {
    const edit = { base: 'spec_a', set: { unit: { currency: 'EUR' } } };
    const part: Part = {
        index: 0,
        status: 'definite',
        dataset: datasetRef('spec_a'),
        sentence: 's',
        alternatives: [
            { relation: 'scope', axis: 'unit', label: 'US dollars', available: true, active: true },
            {
                relation: 'scope',
                axis: 'unit',
                label: 'Euros',
                active: false,
                available: true,
                node: 'EUR',
                edit,
                years: [[2020, 2023]],
                years_without_rate: [[2024, 2024]],
            },
            {
                relation: 'scope',
                axis: 'source',
                label: 'IATI',
                active: false,
                available: false,
                reason: 'no_data_at_place',
                edit,
            },
        ],
    };
    const [unit, source] = scopeOptions(part);

    assert.equal(unit?.axis, 'unit');
    assert.deepEqual(
        unit?.options.map((option) => [option.label, option.active, option.action?.kind ?? null]),
        [
            ['US dollars', true, null],
            ['Euros', false, 'edit'],
        ],
    );
    assert.deepEqual(
        unit?.options.map((option) => option.rateGap),
        [null, 'No exchange rate for 2024, so this shows 2020 to 2023'],
    );
    assert.equal(source?.options[0]?.available, false);
    assert.equal(source?.options[0]?.reason, 'no_data_at_place');

    // Beside a refusal of the dataset's unit, the rows that edit the dataset go.
    const other = { ...unit!.options[1]!, action: { kind: 'dataset', dataset: 'spec_b' } as const };

    assert.deepEqual(datasetScope({ axis: 'unit', options: [...unit!.options, other] }).options, [
        unit!.options[0],
        other,
    ]);
    assert.deepEqual(
        alsoAvailable(part).map((entry) => entry.key),
        ['edit:unit:EUR'],
    );
});

/** Part 0 of the generated folded-units fixture, which lists rule-axis and
 *  source scope options. */
const foldedPart = (): Part =>
    structuredClone(answers['unit-conversion.unitAidFolded.json']?.parts[0]) as Part;

test('a source that changes the family is picked as its dataset, asked as a base', () => {
    const part = foldedPart();
    const dataset = 'spec_0123456789abcdef0123456789abcdef';
    const dac1 = part.alternatives?.find(
        (alternative) => alternative.relation === 'scope' && alternative.label === 'OECD DAC1',
    );

    assert.ok(dac1?.relation === 'scope' && !dac1.edit);
    delete dac1.reason;
    dac1.available = true;
    dac1.dataset = datasetRef(dataset);

    const source = scopeOptions(part).find(({ axis }) => axis === 'source');
    const option = source?.options.find(({ label }) => label === 'OECD DAC1');

    assert.deepEqual(option?.action, { kind: 'dataset', dataset });
    assert.ok(alsoAvailable(part).some((entry) => entry.key === option?.key));
    assert.deepEqual(datasetRequest(dataset), { base: dataset });
});

test('the Why panel says what settled each rule axis, as the name roles say it', () => {
    const part = foldedPart();

    assert.deepEqual(
        whyRows(part)
            .filter((line) => line.kind === 'scope')
            .map((line) => [line.about, line.code, line.text]),
        [
            ['unit', 'assumed', 'Assumed: Current US dollars'],
            [
                'sector',
                'assumed',
                'Assumed: education (CRS 110) + health (CRS 120) + population policy, programme, and reproductive health (CRS 130)',
            ],
            ['measure_basis', 'assumed', 'Assumed: gross disbursements, current USD'],
            ['provider', 'assumed', 'Assumed: bilateral flows only'],
        ],
    );

    const settled = ['asked', 'carried', 'held', 'assumed'] as const;
    let next = 0;

    for (const alternative of part.alternatives ?? []) {
        if (alternative.relation === 'scope' && alternative.settled_by) {
            alternative.settled_by = settled[next];
            next += 1;
        }
    }

    assert.deepEqual(
        whyRows(part)
            .filter((line) => line.kind === 'scope')
            .map((line) => line.text.split(':')[0]),
        ['Asked for', 'Carried from earlier', 'Kept from the dataset', 'Assumed'],
    );
});

test('a refusal states its elected count and turns a dataset `next` into its action', () => {
    const callout = noDataCallout({
        index: 0,
        status: 'no_data',
        sentence: 's',
        tokens: [],
        refusal: {
            code: 'no_member_has_data',
            action: 'fix',
            detail: 'DFO elected 2 readings.',
            next: [{ method: 'GET', href: '/v2/datasets/spec_b' }],
            params: { elected_count: 2 },
        },
    });

    assert.equal(callout?.electedCount, 2);
    assert.equal(callout?.kind, 'studio');
    assert.deepEqual(
        callout?.next.map((entry) => entry.key),
        ['dataset:spec_b'],
    );
});

const SPEC_B = 'spec_0123456789abcdef0123456789abcdeb';
const SPEC_C = 'spec_0123456789abcdef0123456789abcdec';
const EDIT = { base: SPEC_B, set: { unit: { currency: 'EUR' } } };
const ASK: AnswerRequest = { question: 'ODA to Kenya' };

const refusal = (fields: Partial<Refusal>): Refusal => ({
    code: 'no_member_has_data',
    action: 'fix',
    ...fields,
});

const noDataPart = (refused: Refusal): Part => ({
    index: 0,
    status: 'no_data',
    sentence: 's',
    tokens: [],
    refusal: refused,
});

test('a callout leads with its edits when they are all it offers', () => {
    const callout = noDataCallout(
        noDataPart(refusal({ alternatives: [{ relation: 'edit', label: 'Euros', edit: EDIT }] })),
    );

    assert.equal(callout?.kind, 'change');
    assert.deepEqual(
        callout?.changes.map((entry) => entry.action),
        [{ kind: 'edit', edit: EDIT }],
    );
});

test('an edit alternative that also re-asks makes the callout a choice, acting by its edit', () => {
    const callout = noDataCallout(
        noDataPart(
            refusal({
                alternatives: [{ relation: 'edit', label: 'Kenya', edit: EDIT, ask: ASK }],
            }),
        ),
    );

    assert.equal(callout?.kind, 'choose');
    assert.deepEqual(callout?.changes[0]?.action, { kind: 'edit', edit: EDIT });
});

test('a dataset `next` href may carry a query or an origin', () => {
    const callout = noDataCallout(
        noDataPart(
            refusal({
                next: [
                    { method: 'GET', href: `/v2/datasets/${SPEC_B}?format=json` },
                    { method: 'GET', href: `https://api.example.org/v2/datasets/${SPEC_C}` },
                    { method: 'GET', href: `/v2/datasets/${SPEC_C}/versions` },
                ],
            }),
        ),
    );

    assert.deepEqual(
        callout?.next.map((entry) => entry.key),
        [`dataset:${SPEC_B}`, `dataset:${SPEC_C}`],
    );
});

test("a no-data callout reads the part's readings and the refusal's edits, under a gate code", () => {
    const part: Part = {
        ...noDataPart(
            refusal({
                code: 'only_alternate_has_data',
                alternatives: [{ relation: 'edit', label: 'Euros', edit: EDIT }],
            }),
        ),
        alternatives: [{ relation: 'alternate', label: 'B', dataset: datasetRef(SPEC_B) }],
    };
    const callout = noDataCallout(part);

    assert.equal(callout?.code, 'only_alternate_has_data');
    assert.equal(callout?.kind, 'alternate');
    assert.deepEqual(
        callout?.readings.map((entry) => entry.key),
        [`dataset:${SPEC_B}`],
    );
    assert.deepEqual(
        callout?.changes.map((entry) => entry.key),
        ['edit:Euros'],
    );
});

test('a callout lists each dataset once across its readings and next', () => {
    const dataset = datasetRef(SPEC_B);
    const callout = noDataCallout(
        noDataPart(
            refusal({
                alternatives: [
                    { relation: 'alternate', label: 'B', dataset },
                    { relation: 'nearest', label: 'B again', dataset },
                ],
                next: [{ method: 'GET', href: `/v2/datasets/${SPEC_B}` }],
            }),
        ),
    );
    const keys = [...(callout?.readings ?? []), ...(callout?.next ?? [])].map((e) => e.key);

    assert.deepEqual(keys, [`dataset:${SPEC_B}`]);
});

test('Why rows: unique keys, no loose_match, and words for a warning with no detail', () => {
    const part: Part = {
        index: 0,
        status: 'definite',
        dataset: datasetRef(SPEC_B),
        sentence: 's',
        warnings: [
            { code: 'loose_match', severity: 'info', params: { label: 'GDP' } },
            { code: 'not_refreshed', severity: 'warn' },
            { code: 'not_refreshed', severity: 'warn', detail: 'Last refreshed in 2021.' },
            { code: 'some_new_code', severity: 'info' },
        ],
    };
    const rows = whyRows(part);

    assert.deepEqual(
        rows.map((row) => row.key),
        ['warning:not_refreshed', 'warning:not_refreshed#2', 'warning:some_new_code'],
    );
    assert.ok(rows.every((row) => !row.text.includes('_')));
    assert.equal(rows[1]?.text, 'Last refreshed in 2021.');
    assert.equal(rows[2]?.text, 'Some new code');
});

test('a warning whose code the page does not know shows its detail', () => {
    const detail = 'The match is weak.';
    const rows = whyRows({
        index: 0,
        status: 'no_data',
        refusal: { code: 'variable_not_resolved', action: 'fix' },
        warnings: [{ code: 'retrieval_score_weak', severity: 'info', detail }],
    } as Part);

    assert.deepEqual(
        rows.map((row) => [row.key, row.text]),
        [['warning:retrieval_score_weak', detail]],
    );
});

test('a warning with a detail shows it as the API wrote it, and names no member again', () => {
    const members = [
        { id: 'country/KEN', label: 'Kenya' },
        { id: 'country/UGA', label: 'Uganda' },
    ];
    const detail = 'Kenya and 1 other are left out, because their level of place is not known.';
    const textOf = (code: string, own?: string) =>
        warningText({
            code,
            severity: 'warn',
            ...(own && { detail: own }),
            params: { members, kind: 'level_unknown', count: 2 },
        });

    for (const code of ['members_left_out', 'amounts_overlap', 'measures_mixed', 'a_later_code']) {
        assert.equal(textOf(code, detail), detail, code);
    }

    assert.match(textOf('members_left_out'), /left out \(Kenya, Uganda\)$/);
});

test('an overlap warning names the places by their labels and shows no id', () => {
    const world = { id: 'Earth', label: 'World' };
    const kenya = { id: 'country/KEN', label: 'Kenya' };
    const africa = { id: 'africa', label: 'Africa' };
    const nameless = { id: 'country/XYZ', label: 'country/XYZ' };
    const textOf = (params?: Record<string, unknown>) =>
        warningText({
            code: 'places_or_donors_overlap',
            severity: 'warn',
            detail: 'World (Earth) includes Kenya (country/KEN).',
            ...(params ? { params } : {}),
        });
    const cases: [Record<string, unknown> | undefined, string[], RegExp][] = [
        [
            { members: [world, kenya], shared: kenya },
            ['Kenya', 'World'],
            /^Kenya comes into .* twice/,
        ],
        [
            { members: [kenya, world], shared: kenya },
            ['Kenya', 'World'],
            /^Kenya comes into .* twice/,
        ],
        [
            { members: [world, africa], shared: kenya },
            ['Kenya', 'World', 'Africa'],
            /^Kenya comes into .* twice/,
        ],
        [
            { members: [world, africa], shared: kenya, in_some_years_of: 'africa' },
            ['Kenya', 'Africa'],
            /^Kenya may come into /,
        ],
        [{ members: [world, kenya] }, ['World', 'Kenya'], /may come into .* not be checked/],
        [{ members: [kenya], shared: kenya }, ['Kenya'], /more than once/],
        [
            { members: [world, nameless], shared: nameless },
            [],
            /^Some amounts come into .* more than once/,
        ],
        [{ members: [world, nameless] }, [], /may come into .* twice/],
        [{ members: 'Kenya' }, [], /not be checked/],
        [undefined, [], /not be checked/],
    ];

    for (const [params, names, reading] of cases) {
        const text = textOf(params);

        assert.match(text, reading);
        assert.ok(
            names.every((name) => text.includes(name)),
            text,
        );
        assert.doesNotMatch(text, /Earth|country\/|undefined/);
        // The figure may take the two away, so no sentence says that it adds or counts them.
        assert.doesNotMatch(text, /count|add|sum|total/i);
    }
});

test('a filter that leaves no row says so only once every page is read', () => {
    const page = { next: null, loadingMore: false };

    assert.equal(emptyFilterNote([], page), 'no_match');
    assert.equal(emptyFilterNote([], { next: 'p2', loadingMore: true }), 'reading');
    // A page that failed may hold the option.
    assert.equal(emptyFilterNote([], { next: 'p2', loadingMore: false }), null);
    assert.equal(emptyFilterNote(['Uganda'], page), null);
});

test('Why rows list the axes a definite part leaves open, then its licence', () => {
    const part = answers['served-options.servedAidSector.json']?.parts[0] as Part;
    const rows = whyRows(part).filter((row) => row.kind === 'open_axis' || row.kind === 'licence');

    assert.deepEqual(
        rows.map((row) => [row.key, row.text]),
        [
            [
                'open_axis:crsCooperationModality',
                'Left open: cooperation modality, 15 values, 69 unstated',
            ],
            ['open_axis:crsTypeOfFinance', 'Left open: type of finance, 7 values'],
            ['licence', 'Licence: OECD Terms and Conditions'],
        ],
    );
    assert.equal(whyRows(part).at(-1)?.kind, 'licence');
    // An axis the definition binds to several codes varies too, and is not open.
    assert.ok(part.status === 'definite');
    const open_axes = (part.open_axes ?? []).map((axis, at) =>
        at === 0 ? { ...axis, bound: true } : axis,
    );
    const open = whyRows({ ...part, open_axes }).filter(({ kind }) => kind === 'open_axis');

    assert.deepEqual(
        open.map(({ code }) => code),
        ['crsTypeOfFinance'],
    );
});

test("a declined answer's callout offers only asks: a dataset as its base", () => {
    const callout = answerCallout({
        refusal: refusal({
            alternatives: [
                { relation: 'edit', label: 'Euros', edit: EDIT },
                { relation: 'edit', label: 'Kenya', edit: EDIT, ask: ASK },
                { relation: 'nearest', label: 'C', dataset: datasetRef(SPEC_C) },
            ],
            next: [{ method: 'GET', href: `/v2/datasets/${SPEC_B}` }],
        }),
    });
    const actions = calloutActions(callout);

    assert.deepEqual(actions, [
        { kind: 'ask', request: ASK },
        { kind: 'ask', request: { base: SPEC_C } },
        { kind: 'ask', request: { base: SPEC_B } },
    ]);
    actions.forEach((action) => assertAction(action, 'declined answer'));
});

test('a callout with several kinds of choice shows every one: its lead group, then the rest', () => {
    const callout = answerCallout({
        refusal: refusal({
            alternatives: [
                { relation: 'edit', label: 'Kenya', edit: EDIT, ask: ASK },
                { relation: 'nearest', label: 'C', dataset: datasetRef(SPEC_C) },
            ],
            next: [{ method: 'GET', href: `/v2/datasets/${SPEC_B}` }],
        }),
    })!;
    const { lead, more } = calloutChoices(callout);

    assert.equal(callout.kind, 'choose');
    assert.deepEqual(
        lead.map((entry) => entry.action),
        [{ kind: 'ask', request: ASK }],
    );
    assert.deepEqual(
        more.map((entry) => entry.action),
        [
            { kind: 'ask', request: { base: SPEC_C } },
            { kind: 'ask', request: { base: SPEC_B } },
        ],
    );
    assert.equal(
        lead.length + more.length,
        callout.changes.length + callout.readings.length + callout.next.length,
    );
});

// ---------------------------------------------------------------------------
// Tier 2
// ---------------------------------------------------------------------------

const SURFACES = ['measure_menu', 'also_available', 'no_data_callout', 'why_panel'] as const;

type Surface = (typeof SURFACES)[number];
type Offered = Record<Surface, string[]>;

const datasetKey = (kind: string, id: string | undefined) => (id ? [`${kind}:${id}`] : []);

/** An entry's key as `<relation>:<dataset id>`, for an entry that picks a
 *  dataset. */
const entryKey = (entry: ViewEntry): string[] =>
    entry.action.kind === 'dataset' && entry.relation
        ? [`${entry.relation}:${entry.action.dataset}`]
        : [];

/** The keys each surface offers for a v2 part, read from what the page
 *  renders: the measure menu's other measures (measureMenu), the related
 *  measures under Also available (alsoAvailable), the no-data callout's
 *  refusal and readings (noDataCallout), and the Why panel's named nodes and
 *  assumption and departure codes (whyRows) with the source options the
 *  source menu lists (scopeOptions). */
const v2Offered = (part: Part): Offered => {
    const callout = noDataCallout(part);
    const sources = scopeOptions(part).find(({ axis }) => axis === 'source')?.options ?? [];
    const rows = whyRows(part);

    return {
        measure_menu: measureMenu(part).measures.flatMap(entryKey),
        also_available: alsoAvailable(part)
            .filter((entry) => entry.relation === 'related')
            .flatMap(entryKey),
        no_data_callout: callout
            ? [`refusal:${callout.code}`, ...callout.readings.flatMap(entryKey)]
            : [],
        why_panel: [
            ...rows.flatMap((line) => line.nodes.map((node) => `node:${node}`)),
            ...rows
                .filter((line) => line.kind === 'assumption' || line.kind === 'departure')
                .map((line) => `${line.kind}:${line.code}`),
            ...sources.flatMap((option) => (option.node ? [`source:${option.node}`] : [])),
        ],
    };
};

/** The node of an entity-like member: a bare ref, or an object's `ref`. */
const refOf = (value: any): string | undefined =>
    typeof value === 'string' ? value : (value?.ref ?? undefined);

/** The nodes apis's v1 panel names: sentence-plan refs, entities, groups,
 *  facets, the measured property, and the slots the sentence names. */
const v1Nodes = (raw: any): string[] => {
    const spec = raw?.spec ?? raw?.no_data?.flagged_match ?? {};
    const resolved = spec.resolved ?? {};
    const plan: any[] = resolved.sentence_plan ?? [];
    const nodes = new Set<string>();
    const slotKey = (slot: any) => `${slot.key?.axis}:${refOf(slot.key?.property) ?? ''}`;
    const named = new Set(plan.filter((token) => token.text).map((token) => token.binding_ref));

    for (const token of plan) for (const ref of token.entity_refs ?? []) nodes.add(ref);
    for (const entity of resolved.entities ?? []) if (entity.ref) nodes.add(entity.ref);
    for (const group of Object.values<any>(resolved.entity_groups ?? {})) {
        if (group?.ref) nodes.add(group.ref);
    }
    for (const facet of Object.values<any>(resolved.facets ?? {})) {
        if (facet?.ref) nodes.add(facet.ref);
    }
    const measured = refOf(resolved.shape?.measured_property);
    if (measured) nodes.add(measured);

    for (const slot of resolved.slots ?? []) {
        const binding = slot.binding ?? {};
        const node = binding.value?.ref ? refOf(binding.value.ref) : refOf(binding.set_ref);
        if (named.has(slotKey(slot)) && node) nodes.add(node);
    }

    return [...nodes].map((node) => `node:${node}`);
};

const v1Offered = (part: any, raw: any): Offered => {
    const spec = part.spec ?? {};
    const noData = part.no_data;
    const specId = (entry: any) => entry?.definition?.spec_id ?? entry?.spec_id;
    const sources = part.status === 'no_data' || part.status === 'definite' ? part : null;
    const code = noData?.reason ?? noData?.category ?? part.unsupported?.code;

    return {
        measure_menu: measureAlternatives(spec)
            .flatMap((a: any) => datasetKey('measure', specId(a)))
            .slice(0, 3),
        also_available: relatedMeasures(spec)
            .measures.flatMap((m: any) => datasetKey('related', specId(m)))
            .slice(0, 5),
        no_data_callout: [
            ...(code ? [`refusal:${code}`] : []),
            ...(noData?.nearest_real ?? [])
                .slice(0, 3)
                .flatMap((s: any) => datasetKey('nearest', specId(s))),
            ...datasetKey('alternate', specId(noData?.alternate_match)),
        ],
        why_panel: [
            ...v1Nodes(raw),
            ...(part.assumptions ?? []).map((a: any) => `assumption:${a.kind}`),
            ...(part.departures ?? []).map((d: any) => `departure:${d.code}`),
            ...(sources
                ? partSourceRows(sources).flatMap((row) => (row.key ? [`source:${row.key}`] : []))
                : []),
        ],
    };
};

const atPointer = (document: unknown, pointer: string): unknown =>
    pointer
        .split('/')
        .slice(1)
        .reduce<unknown>(
            (value, segment) => (value as Record<string, unknown> | undefined)?.[segment],
            document,
        );

/** The keys `surface` may offer on one side only for part `part` of
 *  `fixture`, as apis licensed them. */
const licensed = (fixture: string, part: number, surface: Surface) =>
    equality.may_differ[fixture]?.[part]?.[surface] ?? { v1_only: {}, v2_only: {} };

type Unlicensed = { fixture: string; part: number; surface: Surface; side: string; key: string };

const unlicensed: Unlicensed[] = [];
// Every one-side key seen, as `fixture|part|surface|side|key`, so each
// license can be checked against a difference it covers.
const seen = new Set<string>();
const judged = new Set<string>();
const modules = new Map<string, Record<string, unknown>>();
let compared = 0;
let differing = 0;

for (const row of manifest.rows) {
    if (row.status !== 'valid' || !row.v2 || row.recorded === false) continue;

    if (!modules.has(row.source)) {
        modules.set(row.source, {
            ...(await import(pathToFileURL(path.join(REPO_ROOT, row.source)).href)),
        });
    }

    const raw = atPointer(modules.get(row.source), row.pointer) as any;
    const v1 = normalizeResponse(raw) as any;
    const v2 = answers[row.v2];

    assert.ok(v2, `${row.v2} is not in fixtureTypes.ts`);
    compared += 1;

    judged.add(row.v2);

    const v1Parts: any[] = v1.parts ?? [];
    const empty = Object.fromEntries(SURFACES.map((s) => [s, []])) as unknown as Offered;
    const count = Math.max(v1Parts.length, v2.parts.length);

    for (let index = 0; index < count; index += 1) {
        const v2Part = v2.parts[index];
        const theirs = v1Parts[index] ? v1Offered(v1Parts[index], raw.parts?.[index]) : empty;
        const ours = v2Part ? v2Offered(v2Part) : empty;

        for (const surface of SURFACES) {
            const a = new Set(theirs[surface]);
            const b = new Set(ours[surface]);
            const allowed = licensed(row.v2, index, surface);
            const sides = [
                ['v1_only', [...a].filter((key) => !b.has(key)), allowed.v1_only],
                ['v2_only', [...b].filter((key) => !a.has(key)), allowed.v2_only],
            ] as const;

            if (sides.some(([, keys]) => keys.length > 0)) differing += 1;

            for (const [side, keys, entries] of sides) {
                for (const key of keys) {
                    seen.add([row.v2, index, surface, side, key].join('|'));

                    if (!(key in entries)) {
                        unlicensed.push({ fixture: row.v2, part: index, surface, side, key });
                    }
                }
            }
        }
    }
}

test('every key a surface offers on one side only is one equality.json licenses there', (t) => {
    t.diagnostic(`${compared} fixtures compared, ${differing} part surfaces differ`);
    assert.ok(compared > 0);
    assert.deepEqual(unlicensed, []);
});

// The other direction of the check above: equality.json licenses only keys
// the surfaces differ on.
test('every key equality.json licenses is a difference the surfaces show', () => {
    const stale: string[] = [];

    for (const [fixture, parts] of Object.entries(equality.may_differ)) {
        if (!judged.has(fixture)) {
            stale.push(`${fixture}: not a compared fixture`);
            continue;
        }

        parts.forEach((surfaces, part) => {
            for (const [surface, sides] of Object.entries(surfaces)) {
                for (const side of ['v1_only', 'v2_only'] as const) {
                    for (const key of Object.keys(sides?.[side] ?? {})) {
                        const id = [fixture, part, surface, side, key].join('|');

                        if (!seen.has(id)) stale.push(id);
                    }
                }
            }
        });
    }

    assert.deepEqual(stale, []);
});

test("equality.json is the website's, and an entry licenses every key it lists", () => {
    assert.equal(equality.format, 3);
    assert.equal(equality.consumer, 'website');

    for (const [fixture, parts] of Object.entries(equality.may_differ)) {
        for (const surfaces of parts) {
            for (const [surface, sides] of Object.entries(surfaces)) {
                assert.ok((SURFACES as readonly string[]).includes(surface), surface);
                assert.ok(sides, `${fixture} ${surface}`);

                for (const entry of [
                    ...Object.values(sides.v1_only),
                    ...Object.values(sides.v2_only),
                ]) {
                    assert.ok(
                        entry in equality.entries,
                        `${fixture} ${surface}: no entry ${entry}`,
                    );
                }
            }
        }
    }
});

test("a picker's current options are the part's names of the role, else the token's node", () => {
    const part: Part = {
        index: 0,
        status: 'definite',
        sentence: 's',
        dataset: datasetRef('spec_a'),
        names: [
            { kind: 'recipient', node: 'country/KEN', label: 'Kenya', origin: 'asked' },
            { kind: 'recipient', node: 'country/UGA', label: 'Uganda', origin: 'asked' },
            { kind: 'source', node: 'country/GTM', label: 'G', origin: 'served' },
        ],
    };
    const groupless = { kind: 'recipient', text: 'Kenya and Uganda', segment: 'heading' as const };
    const items = ['country/GTM', 'country/KEN', 'country/UGA'].map((id) => ({
        kind: 'entity' as const,
        id,
        label: id,
        edits: [],
    }));

    assert.deepEqual(
        pickerOptions('recipient', items, pickerCurrent(part, 'recipient', groupless)).map(
            (row) => [row.key, row.current],
        ),
        [
            ['recipient:country/KEN', true],
            ['recipient:country/UGA', true],
            ['recipient:country/GTM', false],
        ],
    );
    assert.deepEqual(
        pickerCurrent(part, 'provider', {
            kind: 'provider',
            text: 'France',
            node: 'country/FRA',
            segment: 'heading',
        }),
        ['country/FRA'],
    );
});

test("an entity picker row posts route 7's add or remove as given, else its set edit, a slot row its set edit", () => {
    const edit = (value: string): Edit => ({ options: [value] }) as unknown as Edit;
    const offered = (change: OptionEdit['change'], value: string): OptionEdit => ({
        label: value,
        change,
        edit: edit(value),
    });
    const picks = offered('set', 'pick');
    const entity = [
        {
            kind: 'entity' as const,
            id: 'country/KEN',
            label: 'Kenya',
            edits: [picks, offered('remove', 'remove')],
        },
        {
            kind: 'entity' as const,
            id: 'country/UGA',
            label: 'Uganda',
            edits: [picks, offered('add', 'add')],
        },
        { kind: 'entity' as const, id: 'country/TZA', label: 'Tanzania', edits: [picks] },
    ];
    const slot = entity.map(({ id, label }) => ({
        kind: 'slot' as const,
        id,
        label,
        edits: [picks],
    }));
    const actions = (role: string, current: string[]) =>
        Object.fromEntries(
            pickerOptions(role, role === 'recipient' ? entity : slot, current).map((row) => [
                row.label,
                row.action,
            ]),
        );

    assert.deepEqual(actions('recipient', ['country/KEN']), {
        Kenya: { kind: 'edit', edit: edit('remove') },
        Uganda: { kind: 'edit', edit: edit('add') },
        Tanzania: { kind: 'edit', edit: edit('pick') },
    });
    // The current entity with no remove offers nothing, not its own pick.
    assert.equal(
        pickerOptions(
            'recipient',
            [{ kind: 'entity', id: 'country/KEN', label: 'Kenya', edits: [picks] }],
            ['country/KEN'],
        )[0]?.action,
        null,
    );
    // An option of a kind the contract does not list shows its label alone.
    assert.deepEqual(
        pickerOptions('recipient', [{ kind: 'region', id: 'r/1', label: 'East' }], []).map(
            (row) => [row.label, row.meta, row.action],
        ),
        [['East', null, null]],
    );
    assert.deepEqual(actions('crsPurpose', ['country/KEN']), {
        Kenya: null,
        Uganda: { kind: 'edit', edit: edit('pick') },
        Tanzania: { kind: 'edit', edit: edit('pick') },
    });
    assert.deepEqual(pickerClearAction(edit('clear')), { kind: 'edit', edit: edit('clear') });
    assert.equal(pickerClearAction(undefined), null);
});

test('the sentence draws each run of one segment as a block, and only its tokens', () => {
    const part: Part = {
        index: 0,
        status: 'definite',
        dataset: datasetRef(SPEC_B),
        sentence: '2 of 2 parts. ODA to Kenya. 2022, USD, CRS. Assumed: every provider.',
        tokens: [
            { kind: 'text', text: '2 of 2 parts.', segment: 'coverage' },
            { kind: 'text', text: ' ', segment: 'coverage' },
            { kind: 'measure', text: 'ODA', segment: 'heading' },
            { kind: 'text', text: ' to ', segment: 'heading' },
            { kind: 'recipient', text: 'Kenya', node: 'country/KEN', segment: 'heading' },
            { kind: 'text', text: '.', segment: 'heading' },
            { kind: 'text', text: ' ', segment: 'byline' },
            { kind: 'text', text: '2022, USD, ', segment: 'byline' },
            { kind: 'source', text: 'CRS', segment: 'byline' },
            { kind: 'text', text: '.', segment: 'byline' },
            { kind: 'text', text: ' Assumed: every provider.', segment: 'assumption' },
        ],
    };

    assert.deepEqual(
        sentenceBlocks(part).map((block) => [
            block.segment,
            block.tokens.map((token) => token.text).join(''),
        ]),
        [
            ['coverage', '2 of 2 parts.'],
            ['heading', 'ODA to Kenya.'],
            ['byline', '2022, USD, CRS.'],
            ['assumption', ' Assumed: every provider.'],
        ],
    );
    assert.deepEqual(sentenceBlocks({ ...part, tokens: [] }), []);
});

test("every fixture part's sentence blocks draw every token's words, and nothing else", () => {
    const words = (texts: string[]) => texts.join('').split(/\s+/).filter(Boolean);
    const segments = new Set<string>();
    let parts = 0;

    for (const [name, answer] of Object.entries(answers)) {
        for (const part of answer.parts) {
            if (!part.tokens?.length) continue;

            const blocks = sentenceBlocks(part);
            const drawn = blocks.map((block) => block.tokens.map((token) => token.text).join(''));

            blocks.forEach((block) => segments.add(block.segment));
            assert.deepEqual(
                words(drawn.map((text) => ` ${text} `)),
                words(part.tokens.map((token) => token.text)),
                name,
            );
            parts += 1;
        }
    }

    assert.ok(parts > 0, 'no fixture part has tokens');
    assert.deepEqual([...segments].toSorted(), ['assumption', 'byline', 'departure', 'heading']);
});

test('the Why panel lists the names by role, then the publisher codes', () => {
    const part: Part = {
        index: 0,
        status: 'definite',
        dataset: datasetRef(SPEC_B),
        sentence: 's',
        names: [
            { kind: 'code', text: 'DT.ODA.ALLD.CD', exact: true },
            { kind: 'source', node: 'dc/s/IATI', label: 'IATI', origin: 'excluded' },
            { kind: 'recipient', node: 'country/KEN', label: 'Kenya', origin: 'asked' },
            { kind: 'source', node: 'dc/s/CRS', label: 'CRS', origin: 'served' },
            { kind: 'source', node: 'dc/s/CRS', label: 'CRS', origin: 'asked' },
            { kind: 'provider', label: 'every provider', origin: 'assumed' },
            { kind: 'source', node: 'dc/s/DAC1', label: 'DAC1', origin: 'provider_reported' },
            { kind: 'code', text: 'X1', exact: false },
        ],
        assumptions: [{ code: 'open_role', about: 'origin:' }],
    };
    const rows = whyRows(part);

    assert.deepEqual(
        rows.map((row) => [row.kind, row.code, row.nodes, row.exact]),
        [
            ['name', 'asked', ['country/KEN', 'dc/s/CRS'], undefined],
            ['name', 'served', ['dc/s/CRS'], undefined],
            ['name', 'provider_reported', ['dc/s/DAC1'], undefined],
            ['name', 'assumed', [], undefined],
            ['name', 'excluded', ['dc/s/IATI'], undefined],
            ['assumption', 'open_role', [], undefined],
            ['code', 'DT.ODA.ALLD.CD', [], true],
            ['code', 'X1', [], false],
        ],
    );
});

test('an action names its edit kind from what it changes, never as parsed words', () => {
    const edit = (fields: Omit<Edit, 'base'>): ViewAction => ({
        kind: 'edit',
        edit: { base: SPEC_B, ...fields },
    });
    const cases: [ViewAction, string][] = [
        [{ kind: 'dataset', dataset: SPEC_B }, 'dataset'],
        [{ kind: 'ask', request: ASK }, 'pick'],
        [edit({ set: { shape: { variable: 'Count_Person' } } }), 'measure'],
        [edit({ set: { roles: { recipient: ['country/KEN'] } } }), 'entity'],
        [edit({ clear: ['open_roles.provider'] }), 'entity'],
        [edit({ set: { window: { kind: 'latest' } } }), 'window'],
        [edit({ clear: ['facets.provenance'] }), 'facet'],
        [edit({ set: { unit: { currency: 'EUR' } } }), 'slot'],
    ];

    assert.deepEqual(
        cases.map(([action]) => editKindOf(action)),
        cases.map(([, kind]) => kind),
    );
});

test("a catalogue question's callout keeps the place its next reads, in place of Studio", () => {
    const callout = answerCallout(answers['catalogue-kenya.catalogueKenya.json'] as Answer);

    assert.equal(callout?.kind, 'catalogue');
    assert.deepEqual(callout?.catalogue, { place: 'country/KEN' });
    assert.equal(answerCallout({ refusal: refusal({ next: [] }) })?.kind, 'studio');
    assert.deepEqual(
        answerCallout({
            refusal: refusal({ next: [{ method: 'GET', href: '/v2/graph/node?kind=source' }] }),
        })?.catalogue,
        { place: null },
    );
    // Another listing of nodes, or a page of the sources, is no whole catalogue.
    for (const query of ['kind=place', 'kind=source&page_size=5', 'page_token=t&kind=source']) {
        assert.equal(
            answerCallout({
                refusal: refusal({ next: [{ method: 'GET', href: `/v2/graph/node?${query}` }] }),
            })?.kind,
            'studio',
            query,
        );
    }
});

test('Also available lists the related measures before the alternates and scope options', () => {
    const part: Part = {
        index: 0,
        status: 'definite',
        dataset: datasetRef('spec_a'),
        sentence: 's',
        alternatives: [
            { relation: 'alternate', label: 'C', dataset: datasetRef(SPEC_C) },
            {
                relation: 'related',
                label: 'B',
                reason: 'Demographics',
                dataset: datasetRef(SPEC_B),
            },
        ],
    };

    assert.deepEqual(
        alsoAvailable(part).map((entry) => [entry.relation, entry.key]),
        [
            ['related', `dataset:${SPEC_B}`],
            ['alternate', `dataset:${SPEC_C}`],
        ],
    );
});

test('a preview table groups thousands in the value column only', () => {
    const table = previewTable({
        items: [{ stat_var: 'Amount', time_period: '2022', rows: 12345, value: 1234567.891 }],
    });

    assert.deepEqual(table.rows, [['2022', 'Amount', '12345', '1,234,567.89']]);
});

test('a preview table of a share prints its two amounts after the value, their unit in the headings', () => {
    const table = previewTable({
        items: [
            { period: '2022', provider: 'Germany', value: 12, part_value: 3, whole_value: 25 },
            {
                period: '2023',
                provider: 'Germany',
                value: null,
                part_value: null,
                whole_value: null,
            },
        ],
        amounts_unit: { label: 'US Dollar', prices: 'constant', base_year: 2021 },
        next_page_token: 'next',
    });
    const unit = 'US Dollar, constant 2021 prices';

    assert.deepEqual(
        table.columns.map(({ label }) => label),
        ['Period', 'Provider', 'Value', `Part (${unit})`, `Whole (${unit})`],
    );
    assert.deepEqual(table.rows, [
        ['2022', 'Germany', '12', '3', '25'],
        ['2023', 'Germany', '—', '', ''],
    ]);
});

test('a preview table drops the columns every row shares and keeps the period and value', () => {
    const row = (time_period: string, value: number) => ({
        stat_var: 'Amount_Net_Disbursement',
        financingProvider: 'country/GBR',
        financingRecipient: 'country/KEN',
        time_period,
        provenance: 'provenance/ONEDAC2aBilateral',
        value,
    });
    const table = previewTable({ items: [row('2023', 60105898), row('2024', 94393367)] });

    assert.deepEqual(
        table.columns.map((column) => column.label),
        ['Time period', 'Value'],
    );
    assert.deepEqual(table.rows, [
        ['2023', '60,105,898'],
        ['2024', '94,393,367'],
    ]);
    assert.equal(previewTable({ items: [row('2024', 1)] }).columns.length, 6);
});

test('a preview short of the result names its place and variable though the rows it shows share them', () => {
    const row = (time_period: string) => ({
        stat_var: 'LifeExpectancy_Person',
        stat_var_label: 'Life Expectancy',
        observationAbout: 'country/GHA',
        observationAbout_label: 'Ghana',
        observationAbout_code: 'GHA',
        time_period,
        value: 60,
        unit: 'Year',
        provenance: 'dc/base/WorldDevelopmentIndicators',
    });
    const items = [row('1960'), row('1961')];
    const keys = (page: Parameters<typeof previewTable>[0]) =>
        previewTable(page).columns.map(({ key }) => key);
    const named = ['time_period', 'stat_var_label', 'observationAbout_label', 'value'];

    assert.deepEqual(keys({ items, next_page_token: 'next' }), named);
    assert.deepEqual(keys({ items, next_page_token: 'next', total: { series: 2 } }), named);
    // One series, or every row on the page: the rows cannot differ further on.
    for (const page of [
        { items, next_page_token: 'next', total: { series: 1 } },
        { items, total: { rows: 2, series: 2 } },
    ]) {
        assert.deepEqual(keys(page), ['time_period', 'value']);
    }

    // One variable over several places: its column drops and the place stays.
    const part = { coverage: { rows: 500, series: 9 }, members: { count: 4, served: 1 } };

    assert.deepEqual(keys({ items, next_page_token: 'next', total: partTotal(part) }), [
        'time_period',
        'observationAbout_label',
        'value',
    ]);
    // A last page is whole, whatever row count the answer estimated.
    assert.deepEqual(keys({ items, total: partTotal(part) }), ['time_period', 'value']);

    // A version's facts preview gives its rows' labels alone, and no page token.
    const facts = previewTable({
        items: ['1960', '1961'].map((period) => ({
            period,
            provider: 'Germany',
            observationAbout: 'Ghana',
            value: 60,
        })),
        total: {
            rows: 130,
            series: 2,
            dimensions: [
                { name: 'provider', count: 1 },
                { name: 'observationAbout', count: 2 },
            ],
        },
    });

    assert.deepEqual(facts.rows[0], ['1960', 'Ghana', '60']);
    assert.equal(facts.columns[1]?.label, 'Place');
    assert.equal(facts.more, true);
});

test('a preview words the unit for the value beside it', () => {
    const items = [
        { period: '1960', unit: 'Year', value: 60 },
        { period: '1961', unit: 'Year', value: 1 },
        { period: '1962', unit: 'Percent', value: 5 },
    ];

    assert.deepEqual(
        previewTable({ items }).rows.map(([, unit]) => unit),
        ['Years', 'Year', 'Percent'],
    );
    assert.equal(previewView({ period: '1960', value: 60, unit: 'Year' })?.unit, 'Years');
    assert.equal(previewView({ period: '1961', value: 1, unit: 'Year' })?.unit, 'Year');
});

test("a preview table shows a role's label in place of its id, code and party columns", () => {
    const row = (recipient: string, label: string, code: string) => ({
        stat_var: 'Amount_Net_Disbursement',
        financingRecipient: recipient,
        financingRecipient_label: label,
        financingRecipient_code: code,
        financingRecipient_code_system: 'iso3166-1-alpha3',
        financingRecipient_party_kind: `kind/${code}`,
        financingRecipient_type: `type/${code}`,
        financingRecipient_party_class: `class/${code}`,
        financingRecipient_party_whole: `whole/${code}`,
        time_period: '2024',
        value: 1,
    });
    const table = previewTable({
        items: [row('country/KEN', 'Kenya', 'KEN'), row('country/UGA', 'Uganda', 'UGA')],
    });

    assert.deepEqual(
        table.columns.map((column) => [column.key, column.label]),
        [
            ['time_period', 'Time period'],
            ['financingRecipient_label', 'Financing recipient'],
            ['value', 'Value'],
        ],
    );
    assert.deepEqual(
        table.rows.map((cells) => cells[1]),
        ['Kenya', 'Uganda'],
    );
});

test('a preview table shows a variable by its name, and by its id where it has none', () => {
    const row = (stat_var: string, stat_var_label: string | null) => ({
        stat_var,
        stat_var_label,
        time_period: '2024',
        value: 1,
    });
    const variables = (items: ReturnType<typeof row>[]) =>
        previewTable({ items }).rows.map((cells) => cells.slice(1, -1));

    assert.deepEqual(variables([row('Amount_A', 'Aid'), row('Amount_B', null)]), [
        ['Aid'],
        ['Amount_B'],
    ]);
    assert.deepEqual(variables([row('Amount_A', null), row('Amount_B', null)]), [
        ['Amount_A'],
        ['Amount_B'],
    ]);
    // Two variables of one name are told apart by their ids.
    assert.deepEqual(variables([row('Amount_A', 'Aid'), row('Amount_B', 'Aid')]), [
        ['Aid (Amount_A)'],
        ['Aid (Amount_B)'],
    ]);
    assert.deepEqual(variables([row('Amount_A', 'Aid'), row('Amount_A', 'Aid')]), [[], []]);
});

test('the unit token opens a picker only when the answer states unit scope alternatives', () => {
    const part = (alternatives: Part['alternatives']): Part => ({
        index: 0,
        status: 'definite',
        dataset: datasetRef('spec_a'),
        sentence: 's',
        alternatives,
    });
    const edit = { base: 'spec_a', set: { unit: { currency: 'EUR' } } };

    assert.equal(offersUnitScope(part(undefined)), false);
    assert.equal(
        offersUnitScope(
            part([
                {
                    relation: 'scope',
                    axis: 'source',
                    label: 'IATI',
                    active: false,
                    available: true,
                    edit,
                },
            ]),
        ),
        false,
    );
    assert.equal(
        offersUnitScope(
            part([
                {
                    relation: 'scope',
                    axis: 'unit',
                    label: 'US dollars',
                    available: true,
                    active: true,
                },
            ]),
        ),
        true,
    );
});
