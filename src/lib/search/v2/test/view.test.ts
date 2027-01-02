/**
 * The v2 view over every generated v2 fixture: each surface builds for every
 * part, and every action it offers fits the contract (a dataset id as
 * `SpecId`, an edit as `Edit`, an ask as `AnswerRequest`).
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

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
    aboutAnswer,
    allYearsAction,
    openLines,
    placedAxes,
    rowCount,
    tokenAxes,
    yearsAction,
    yearsChoice,
    pickerClearAction,
    pickerCurrent,
    pickerOptions,
    partTotal,
    optionalColumns,
    previewTable,
    previewView,
    datasetScope,
    scopeOptions,
    sentenceBlocks,
    whyRows,
    type Callout,
    type ViewAction,
    VALUE_FACTS,
} from '../view.ts';
import { warningText } from '../warnings.ts';
import { datasetRequest } from '../run.ts';
import { generatedAnswers } from './fixtureTypes.ts';
import { assertSchema } from './runFixtures.ts';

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
            // The unit is left out: the part's names state it.
            [
                'sector',
                'assumed',
                'Assumed: education (CRS 110) + health (CRS 120) + population policy, programme, and reproductive health (CRS 130)',
            ],
            ['measure_basis', 'assumed', 'Assumed: gross disbursements, current USD'],
            ['flow_scope', 'assumed', 'Assumed: bilateral flows only'],
        ],
    );

    const settled = ['asked', 'carried', 'held'] as const;
    let next = 0;

    for (const alternative of part.alternatives ?? []) {
        if (
            alternative.relation === 'scope' &&
            alternative.axis !== 'unit' &&
            alternative.settled_by
        ) {
            alternative.settled_by = settled[next];
            next += 1;
        }
    }

    assert.deepEqual(
        whyRows(part)
            .filter((line) => line.kind === 'scope')
            .map((line) => line.text.split(':')[0]),
        ['Asked for', 'Carried from earlier', 'Kept from the dataset'],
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

    for (const code of [
        'members_left_out',
        'amounts_overlap',
        'places_or_donors_overlap',
        'measures_mixed',
        'a_later_code',
    ]) {
        assert.equal(textOf(code, detail), detail, code);
    }

    assert.match(textOf('members_left_out'), /left out \(Kenya, Uganda\)$/);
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

test('a CSV can leave out what names another column, and no column the rule does not know', () => {
    assert.deepEqual(
        optionalColumns([
            ...['stat_var', 'stat_var_label', 'time_period', 'value', 'part_value', 'whole_value'],
            ...['financingRecipient', 'financingRecipient_label', 'financingRecipient_code'],
            ...['financingRecipient_code_system', 'financingRecipient_party_kind'],
            ...['financingRecipient_type', 'financingRecipient_party_class'],
            ...['financingRecipient_party_class_label', 'financingRecipient_party_whole'],
            ...['unit', 'unit_label', 'currency', 'area_code', 'provenance'],
        ]),
        [
            ...['stat_var_label', 'part_value', 'whole_value', 'financingRecipient_label'],
            ...['financingRecipient_code', 'financingRecipient_code_system'],
            // The class has a label of its own, so the rows are by it and it stays.
            ...['financingRecipient_party_class_label', 'unit_label'],
        ],
    );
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
        ['Year', 'Provider', 'Value', `Part (${unit})`, `Whole (${unit})`],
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
        ['Year', 'Value'],
    );
    assert.deepEqual(table.rows, [
        ['2023', '60,105,898'],
        ['2024', '94,393,367'],
    ]);
    assert.equal(previewTable({ items: [row('2024', 1)] }).columns.length, 6);
});

test('every column the contract declares for a row, but its variable, period and value, says something of the value', () => {
    const { components } = JSON.parse(
        readFileSync(new URL('./fixtures/runtime-openapi.strict.json', import.meta.url), 'utf8'),
    ) as { components: { schemas: { FrameRow: { properties: Record<string, unknown> } } } };
    const declared = Object.keys(components.schemas.FrameRow.properties)
        .map((column) => column.replace(/_label$/, ''))
        .filter((column) => !['stat_var', 'time_period', 'value'].includes(column));

    assert.deepEqual([...VALUE_FACTS].toSorted(), [...new Set(declared)].toSorted());
});

test('a preview short of the result shows no fact of the value that its rows share', () => {
    const row = (time_period: string) => ({
        stat_var: 'Amount',
        financingRecipient: 'country/KEN',
        time_period,
        value: 60,
        unit: 'CurrencyUSD',
        unit_label: 'Constant 2023 US dollars',
        currency: 'USD',
        price_basis: 'constant',
        base_year: 2023,
        provenance: 'provenance/CRS',
        provenance_label: 'OECD CRS',
    });
    const table = previewTable({ items: [row('2022'), row('2023')], next_page_token: 'next' });

    assert.deepEqual(
        table.columns.map(({ key }) => key),
        ['time_period', 'stat_var', 'financingRecipient', 'value'],
    );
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

    const grown = previewView({ period: '1961', value: 11.84, unit: 'RelativeChange' });

    assert.deepEqual([grown?.value, grown?.unit], ['1,184%', null]);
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
            ['time_period', 'Year'],
            ['financingRecipient_label', 'Recipient'],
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

const scope = (axis: string, label: string, more: object = {}) =>
    ({ relation: 'scope', axis, label, active: false, available: true, ...more }) as NonNullable<
        Part['alternatives']
    >[number];

const token = (kind: string, text: string, more: object = {}) =>
    ({ kind, text, segment: 'heading', ...more }) as NonNullable<Part['tokens']>[number];

const DEFINITE = {
    index: 0,
    status: 'definite',
    dataset: datasetRef(SPEC_B),
    sentence: 's',
} as const;

test('a token opens the axes it words, and "Also available" leaves those out', () => {
    const edit = (key: string) => ({ edit: { base: SPEC_B, set: { [key]: 'x' } } });
    const part: Part = {
        ...DEFINITE,
        tokens: [token('measure', 'net'), token('unit', 'dollars'), token('source', 'DAC2a')],
        alternatives: [
            scope('measure_basis', 'gross', edit('measure_basis')),
            scope('flow_scope', 'imputed', edit('flow_scope')),
            scope('unit', 'euros', { edit: { base: SPEC_B, set: { unit: { currency: 'EUR' } } } }),
            // An axis with nothing to pick opens no menu, but for the unit.
            scope('source', 'IATI', { available: false }),
            scope('sector', 'health', edit('sector')),
        ],
    };
    const axes = scopeOptions(part);

    assert.deepEqual(
        part.tokens!.map((entry) => tokenAxes(entry, axes).map(({ axis }) => axis)),
        [['measure_basis', 'flow_scope'], ['unit'], []],
    );
    assert.deepEqual(
        tokenAxes(
            token('unit', 'dollars'),
            scopeOptions({ ...part, alternatives: [scope('unit', 'dollars', { active: true })] }),
        ).map(({ axis }) => axis),
        ['unit'],
    );
    // The unit's picker lists currencies alone, so its other options stay here.
    assert.deepEqual(
        alsoAvailable(part, placedAxes(part, axes)).map(({ label }) => label),
        ['euros', 'health'],
    );
});

test('the years menu opens on the years read, and each pick fits the contract', () => {
    const coverage = { from: 2015, to: 2023, years_with_data: { from: 1960, to: 2025 } };

    assert.deepEqual(yearsChoice({ coverage }, token('period', '2015 to 2023')), {
        from: '2015',
        to: '2023',
        data: { from: 1960, to: 2025 },
        all: false,
    });
    assert.equal(yearsChoice({ coverage }, token('period', '1960 to 2025')).all, true);

    const since = yearsChoice({ coverage }, token('period', 'since 2015'));

    assert.deepEqual([since.from, since.to, since.all], ['2015', '', false]);

    for (const [text, from, to, all] of [
        ['in 2020', '2020', '2020', false],
        ['in March 2012', '2012', '2012', false],
        ['until 2020', '', '2020', false],
        ['since 1960', '1960', '', true],
    ] as const) {
        const choice = yearsChoice({ coverage }, token('period', text));

        assert.deepEqual([choice.from, choice.to, choice.all], [from, to, all], text);
    }

    const windowOf = (from: string, to: string) => {
        const action = yearsAction(DEFINITE, from, to);

        assertAction(action, `${from}-${to}`);

        return action?.kind === 'edit' ? action.edit.set?.window : null;
    };

    for (const [from, to, window] of [
        ['2018', '2020', { kind: 'range', from: 2018, to: 2020 }],
        ['2020', '2018', { kind: 'range', from: 2018, to: 2020 }],
        ['2018', '', { kind: 'range', from: 2018 }],
        ['', ' 2020 ', { kind: 'range', to: 2020 }],
        ['', '', null],
        ['201', '2020', null],
    ] as const) {
        assert.deepEqual(windowOf(from, to), window, `${from}-${to}`);
    }

    // The edit replaces the window, so it asks again for the held-back years served.
    const run = { start_year: 2026, end_year: 2050, source: 'dc/x' };
    const held = {
        ...DEFINITE,
        coverage: {
            held_back_runs: [
                { ...run, partial: false, served: true },
                { ...run, partial: true, served: false },
            ],
        },
    };

    for (const action of [allYearsAction(held), yearsAction(held, '2035', '')]) {
        assertAction(action, 'held-back years');
        assert.deepEqual(
            action?.kind === 'edit' && (action.edit.set?.window as { include?: string[] }).include,
            ['projected'],
        );
    }
});

test('what the sentence and the page state is listed once', () => {
    const part: Part = {
        ...DEFINITE,
        names: [
            { kind: 'unit', origin: 'assumed', label: 'Current US dollars' },
        ] as unknown as Part['names'],
        alternatives: [
            scope('unit', 'Current US dollars', { active: true, settled_by: 'assumed' }),
            scope('measure_basis', 'net', { active: true, settled_by: 'assumed' }),
        ],
        warnings: [
            { code: 'unit_defaulted', severity: 'warning', detail: 'defaulted' },
            { code: 'break_in_series', severity: 'warning', detail: 'a break' },
            { code: 'note', severity: 'info', detail: 'a note' },
            {
                code: 'members_absent_from_graph',
                severity: 'info',
                detail: '3 series are missing: Amount_FinancialFlow_Gross_Disbursement_CRSTypeOfFlow10',
            },
            { code: 'direction_discarded', severity: 'warning', detail: 'in other words' },
        ] as unknown as Warning[],
        departures: [
            { code: 'direction_discarded', detail: 'No recipients' },
        ] as Part['departures'],
    };
    const assumed = whyRows(part).filter(({ text }) => text.includes('Current US dollars'));

    assert.equal(assumed.length, 1);
    assert.deepEqual(
        openLines(part).map(({ code }) => code),
        ['direction_discarded', 'break_in_series'],
    );

    const { notes } = aboutAnswer(part, null);

    assert.deepEqual(notes, ['Defaulted', 'A note', '3 series are missing.']);
});

test("the panel reads the answer until the version's facts are in", () => {
    const part: Part = {
        ...DEFINITE,
        tokens: [token('source', 'OECD DAC2a')],
        coverage: { rows: 9 },
        licence: { label: 'Terms', url: 'https://oecd.org/terms' },
        names: [{ kind: 'source', origin: 'provider_reported', label: 'CRS' }] as Part['names'],
        open_axes: ['crsPurpose', 'nettingBasis'].map((axis) => ({
            axis,
            values: [],
            distinct: 2,
            unstated: 0,
            summable: axis === 'crsPurpose',
        })),
    };

    assert.deepEqual(rowCount(part, null), { rows: 9, upTo: true });
    assert.deepEqual(rowCount({ ...part, coverage: { rows: 9, rows_exact: true } }, null), {
        rows: 9,
        upTo: false,
    });
    assert.equal(rowCount({ ...part, coverage: undefined }, null), null);

    const before = aboutAnswer(part, null);

    assert.match(before.cite, /^OECD DAC2a, via/);
    assert.ok(before.notes.some((note) => note.includes('CRS')));
    // Only an axis whose values add up is inside the total.
    assert.deepEqual([before.inside.length, before.open.length], [1, 1]);
    assert.equal(before.sources[0]?.licence?.url, 'https://oecd.org/terms');

    const version = {
        coverage: { rows: 8 },
        cite_text: 'OECD DAC2A (2026)',
        citation: [{ ref: 'dc/x', source: 'OECD DAC2A', publisher: 'OECD', licence: 'Terms' }],
    };
    const after = aboutAnswer(part, version);

    assert.deepEqual(rowCount(part, version), { rows: 8, upTo: false });
    assert.equal(after.cite, version.cite_text);
    assert.deepEqual(after.sources, [
        {
            name: 'OECD DAC2A',
            node: 'dc/x',
            publisher: 'OECD',
            licence: { label: 'Terms', url: null },
        },
    ]);
});

test("a reading's card never shows a reason code", () => {
    const reasons = ['name_ambiguous', 'a_new_code'].map((reason) => ({
        dataset: datasetRef(SPEC_B),
        sentence: 's',
        reason,
    }));
    const part = {
        index: 0,
        status: 'candidates',
        candidates: reasons,
        candidates_total: 2,
    } as unknown as Part;
    const [known, unknown] = candidateCards(part)!.cards;

    assert.ok(known?.reason && !known.reason.includes('_'));
    assert.equal(unknown?.reason, null);
});

test('a variable column shows only where its axis columns leave two variables alike', () => {
    const row = (variable: string, purpose: string) => ({
        stat_var: variable,
        stat_var_label: `Aid for ${variable}`,
        crsPurpose: purpose,
        crsPurpose_label: purpose,
        financingProvider_label: `donor of ${variable}`,
        time_period: '2022',
        value: 1,
    });
    const labels = (items: Record<string, unknown>[]) =>
        previewTable({ items }).columns.map(({ label }) => label);

    assert.deepEqual(labels([row('a', 'health'), row('b', 'water')]), [
        'Year',
        'Purpose',
        'Provider',
        'Value',
    ]);
    assert.ok(
        labels([row('a', 'health'), row('b', 'health'), row('c', 'water')]).includes('Variable'),
    );
});

test('a preview table writes each value in the unit of its row', () => {
    const row = (value: number, unit: string) => ({ period: '2022', value, unit });
    const { columns, rows } = previewTable({
        items: [row(11.84, 'RelativeChange'), row(5.333, 'Percent'), row(0.0042, 'USDollar')],
    });
    const at = columns.findIndex(({ key }) => key === 'value');

    assert.deepEqual(
        rows.map((cells) => cells[at]),
        ['1,184%', '5.33%', '0.0042'],
    );
});
