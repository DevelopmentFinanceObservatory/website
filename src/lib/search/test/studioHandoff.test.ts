/* eslint-disable @typescript-eslint/no-explicit-any -- reads the raw wire fixtures */
/**
 * `studioHandoff.ts`: the question and seeds a Studio action hands over,
 * and Studio's URL for them. The last test follows the design's case: an
 * `explain` question, its place and year edited, then a Studio click.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { MAX_PROPS_BYTES } from '../../events/limits.ts';
import { EVENT_SAMPLE, searchEventName, searchEventProps } from '../searchEvents.ts';
import { flattenSpec, unflattenSpec } from '../searchClient.ts';
import { planSentenceText } from '../sentencePlan.ts';
import {
    handoffEdited,
    handoffFromExample,
    handoffQuestion,
    handoffSeeds,
    handoffSeedsV2,
    handoffTargetV2,
    handoffVia,
    searchFromExample,
    studioHref,
} from '../studioHandoff.ts';
import {
    type DefiniteHydratedPart,
    type HydratedPart,
    knownPart,
    type Operation,
    type Part,
    type PartSpec,
    type SentenceToken,
    type Spec,
} from '../types.ts';
import { searchSharePart } from '../searchShareRequest.ts';
import type { AnswerStep, Part as PartV2 } from '../v2/types.ts';
import { sharedVersionParts } from '../v2/versionOpen.ts';
import { observationCount, withdrawnNotes } from '../view.ts';
import { isWithdrawn, previewPart, servedParts, WITHDRAWN_TEXT } from '../withdrawn.ts';
import { datasetRef } from '../../test/contractBodies.ts';
import { readable, resolution } from './fixtures/resolution.ts';
import { fixtures, type FixtureName } from './fixtures/index.ts';

/** The fixture's normalized parts as a settled run holds them. */
function hydratedParts(name: FixtureName): HydratedPart[] {
    const parts: Part[] = resolution(fixtures[name]).parts;

    return parts.map((part, index) => {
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
}

const wireSpecOf = (name: FixtureName, index = 0) => (fixtures[name] as any).parts[index].spec;

test('handoffQuestion is the query until a part is edited', () => {
    assert.equal(
        handoffQuestion({ query: 'Why did it fall?', edited: false, sentence: 'Aid to Kenya.' }),
        'Why did it fall?',
    );
});

test('handoffQuestion is the rendered sentence once a part is edited', () => {
    assert.equal(
        handoffQuestion({ query: 'Why did it fall?', edited: true, sentence: ' Aid to Kenya. ' }),
        'Aid to Kenya.',
    );
});

test('handoffQuestion keeps the query when an edited answer has no sentence', () => {
    assert.equal(
        handoffQuestion({ query: 'Why did it fall?', edited: true, sentence: null }),
        'Why did it fall?',
    );
});

test('handoffSeeds hands over the wire spec and the operations of a definite part', () => {
    assert.deepEqual(handoffSeeds(hydratedParts('definite-rank-operation')), [
        {
            spec: wireSpecOf('definite-rank-operation'),
            operations: [{ verb: 'rank', phrase: 'top 5 donors', over: 'origin' }],
        },
    ]);
});

test("handoffSeeds hands over a Spec's groups with their node under `ref`, the keys Studio's seed accepts", () => {
    const [seed] = handoffSeeds(hydratedParts('region-group'));

    assert.deepEqual((seed?.spec.resolved as any).entity_groups, {
        observationAbout: { ref: 'africa', label: 'Africa', entity_type: 'Continent' },
    });
});

test('handoffSeeds skips a part that is not definite', () => {
    const seeds = handoffSeeds(hydratedParts('two-part-ambiguous'));

    assert.deepEqual(
        seeds.map((seed) => seed.spec.spec_id),
        [wireSpecOf('two-part-ambiguous').spec_id],
    );
});

test('handoffSeeds gives a folded part one seed with the operations of both', () => {
    const [part] = hydratedParts('definite-rank-operation');
    const folded: HydratedPart = {
        ...part,
        index: 1,
        part: {
            ...part.part!,
            operations: [
                { verb: 'rank', phrase: 'top 5 donors', over: 'origin' },
                { verb: 'growth', phrase: 'change since 2015', over: null },
                // A verb Studio's wire does not name stays out of the seed.
                { verb: 'tally', phrase: 'tally them', over: null },
            ],
        },
    };
    const seeds = handoffSeeds([part, folded]);

    assert.equal(seeds.length, 1);
    assert.deepEqual(
        seeds[0].operations.map((operation) => operation.verb),
        ['rank', 'growth'],
    );
});

for (const [name, spec] of [
    ['with no definition', (read: Spec): PartSpec => ({ ...read, definition: null })],
    [
        'the site could not read',
        (read: Spec): PartSpec => ({ ...read, stat_vars_unreadable: true }),
    ],
] as const) {
    test(`handoffSeeds skips a spec ${name}, which Studio would refuse`, () => {
        const [part] = hydratedParts('definite-single');
        const definite = knownPart(part.part);

        assert.ok(definite?.status === 'definite');

        const left: HydratedPart = {
            ...part,
            part: { ...definite, spec: spec(readable(definite.spec)) },
        };

        assert.equal(handoffSeeds([part]).length, 1);
        assert.deepEqual(handoffSeeds([left]), []);
    });
}

test('unflattenSpec keeps the trace flattenSpec also reads as `resolution`', () => {
    const wire = structuredClone(wireSpecOf('definite-single'));

    wire.resolved.trace = { resolved_entities: [{ ref: 'country/KEN' }] };

    assert.deepEqual(unflattenSpec(readable(flattenSpec(wire))), wire);
});

const KENYA_ID = `spec_${'a'.repeat(32)}`;
const GHANA_ID = `spec_${'b'.repeat(32)}`;

const definiteV2 = (id: string, steps?: AnswerStep[]): PartV2 => ({
    index: 0,
    status: 'definite',
    dataset: { id, href: `/v2/datasets/${id}` },
    sentence: 'Aid to Kenya',
    ...(steps && { steps }),
});

test("handoffSeedsV2 hands over each definite part's dataset and the steps Studio reads", () => {
    const parts: PartV2[] = [
        definiteV2(KENYA_ID, [
            { verb: 'rank', phrase: 'top 5 donors', over: 'origin' },
            { verb: 'growth', phrase: 'change since 2015', over: null },
            // A verb, an axis, a phrase or a period Studio's wire does not take stays out.
            { verb: 'tally', phrase: 'tally them' },
            { verb: 'rank', phrase: 'top regions', over: 'region' },
            { verb: 'rank' } as AnswerStep,
            { verb: 'rank', phrase: 'top 3', period: 2030 },
        ]),
        { index: 1, status: 'unsupported', refusal: { code: 'x', action: 'stop' } } as PartV2,
        definiteV2(GHANA_ID),
        definiteV2(KENYA_ID, [
            { verb: 'rank', phrase: 'top 5 donors', over: 'origin' },
            { verb: 'explain', phrase: 'why did it fall' },
        ]),
    ];

    assert.deepEqual(handoffSeedsV2(parts), [
        {
            dataset: { id: KENYA_ID, href: `/v2/datasets/${KENYA_ID}` },
            steps: [
                { verb: 'rank', phrase: 'top 5 donors', over: 'origin' },
                { verb: 'growth', phrase: 'change since 2015', over: null },
                { verb: 'explain', phrase: 'why did it fall' },
            ],
        },
        { dataset: { id: GHANA_ID, href: `/v2/datasets/${GHANA_ID}` }, steps: [] },
    ]);
});

// The seed of services/harness/tests/wire_fixtures/studio/request-24-turn-seeded-forecast.json
// in dfo-ai, the form the harness's `Seed` (harness/wire/seed.py) validates.
const HARNESS_FORECAST_SEED = {
    dataset: {
        id: 'spec_3c1a9e27d84b4f0e9a6b52d17c08e4f3',
        href: '/v2/datasets/spec_3c1a9e27d84b4f0e9a6b52d17c08e4f3',
    },
    steps: [{ verb: 'forecast', phrase: 'through 2030', over: 'year', period: 2030 }],
};

test("handoffSeedsV2 writes a forecast's year as its step's period, the harness's seed form", () => {
    const [seed, ...rest] = handoffSeedsV2([
        definiteV2('spec_3c1a9e27d84b4f0e9a6b52d17c08e4f3', [
            { verb: 'forecast', phrase: 'through 2030', over: 'year', period: 2030 },
        ]),
    ]);

    assert.deepEqual(rest, []);
    assert.deepEqual(seed, HARNESS_FORECAST_SEED);
    assert.equal(JSON.stringify(seed), JSON.stringify(HARNESS_FORECAST_SEED));
});

test('handoffTargetV2 carries the seed token when the parts have seeds', () => {
    const target = (seedToken: string | null) =>
        new URL(
            handoffTargetV2({
                query: 'aid to Kenya',
                edited: false,
                sentence: null,
                trigger: 'button',
                fromExample: false,
                traceId: null,
                seedToken,
            }).href,
            'https://site.test',
        ).searchParams.get('seed');

    assert.equal(target('tok-1'), 'tok-1');
    assert.equal(target(null), null);
});

test('studioHref carries the question, and the token when there is one', () => {
    assert.equal(studioHref('Aid to Kenya?', null), '/studio?q=Aid+to+Kenya%3F');
    assert.equal(studioHref('Aid to Kenya?', 'abc-123'), '/studio?q=Aid+to+Kenya%3F&seed=abc-123');
    assert.equal(
        studioHref('Aid to Kenya?', 'abc-123', { via: 'example', traceId: 't-1' }),
        '/studio?q=Aid+to+Kenya%3F&seed=abc-123&via=example',
    );
    assert.equal(
        studioHref('Why is aid falling?', null, { via: 'route_auto', traceId: 't-1' }),
        '/studio?q=Why+is+aid+falling%3F&via=route_auto&trace=t-1',
    );
    assert.equal(
        studioHref('Why is aid falling?', 'abc-123', { via: 'route_auto', holdToken: 'h-1' }),
        '/studio?q=Why+is+aid+falling%3F&seed=abc-123&via=route_auto&hold=h-1',
    );
});

// A routed question keeps its example source beside the route's `via`; a
// click on an example says so in `via` itself.
test('studioHref marks a routed example question, and only a routed one', async (t) => {
    const cases: [Parameters<typeof studioHref>[2], string | null][] = [
        [{ via: 'route_auto', fromExample: true }, '1'],
        [{ via: 'route_offer', fromExample: true }, '1'],
        [{ via: 'route_offer', fromExample: false }, null],
        [{ via: 'example', fromExample: true }, null],
        [{ fromExample: true }, null],
    ];

    for (const [options, expected] of cases) {
        await t.test(JSON.stringify(options), () => {
            const params = new URL(studioHref('Aid?', null, options), 'https://example.org')
                .searchParams;

            assert.equal(params.get('example'), expected);
        });
    }
});

test('handoffVia names a routed handoff by its route, and a click by its example', async (t) => {
    const cases: [Parameters<typeof handoffVia>[0], ReturnType<typeof handoffVia>][] = [
        [{ trigger: 'auto', fromExample: true }, 'route_auto'],
        [{ trigger: 'offer', fromExample: false }, 'route_offer'],
        [{ trigger: 'out_of_prompts', fromExample: false }, 'route_offer'],
        [{ trigger: 'button', fromExample: true }, 'example'],
        [{ trigger: 'button', fromExample: false }, null],
    ];

    for (const [input, expected] of cases) {
        await t.test(`${input.trigger}, fromExample ${input.fromExample}`, () =>
            assert.equal(handoffVia(input), expected),
        );
    }
});

test('a Studio click after a place and year edit hands over the edited question and seed', () => {
    const query = 'Why did the population of Ethiopia fall in 2023?';
    const before = hydratedParts('definite-explain-operation');

    // Before the edit: the query, and the seed of the Ethiopia 2023 dataset.
    assert.equal(
        handoffQuestion({
            query,
            edited: false,
            sentence: planSentenceText(
                resolution(fixtures['definite-explain-operation']).sentence_plan,
            ),
        }),
        query,
    );
    assert.deepEqual((handoffSeeds(before)[0].spec.definition.identity as any).entities, {
        observationAbout: ['country/ETH'],
    });

    // The edit's answer replaces every part; the user has an edit on record.
    const edited = resolution(fixtures['definite-explain-edited']);
    const after = hydratedParts('definite-explain-edited');
    const question = handoffQuestion({
        query,
        edited: true,
        sentence: planSentenceText(edited.sentence_plan),
    });
    const [seed, ...rest] = handoffSeeds(after);
    const { identity } = seed.spec.definition as any;

    assert.equal(question, 'Total population in Kenya in 2022, according to 4 sources.');
    assert.deepEqual(rest, []);
    assert.deepEqual(identity.entities, { observationAbout: ['country/KEN'] });
    assert.deepEqual(identity.requested_window, {
        kind: 'range',
        start_year: 2022,
        end_year: 2022,
    });
    assert.equal(seed.spec.spec_id, 'spec_5b64672651da42cf4fd87664c7723c59');
    assert.deepEqual(seed.spec, wireSpecOf('definite-explain-edited'));
    assert.deepEqual(seed.operations, [{ verb: 'explain', phrase: 'why did it fall', over: null }]);

    // The click's event describes the same answer.
    const props = searchEventProps({
        query,
        edited: true,
        kind: 'resolution',
        reason: null,
        parts: after,
    });

    assert.equal(props.edited, true);
    assert.deepEqual(props.operations, ['explain']);
    assert.deepEqual(props.specIds, ['spec_5b64672651da42cf4fd87664c7723c59']);
    assert.equal(props.resolved.length, 1);
});

test('a Studio click on an opened share saved after an edit hands over the sentence and its seed', () => {
    // The sharer asked about Ethiopia in 2023, edited to Kenya in 2022 and
    // shared. The link replays the Kenya 2022 identity under the sharer's
    // original query, and the opener has made no edit of their own.
    const query = 'Why did the population of Ethiopia fall in 2023?';
    // The plan's byline stays off the question.
    const opened = resolution(fixtures['definite-explain-edited']);
    const plan: SentenceToken[] = [
        ...(opened.sentence_plan ?? []),
        { kind: 'slot', text: ' Persons.', axis: 'unit', segment: 'byline', entity_refs: [] },
    ];
    const edited = handoffEdited({ editCount: 0, fromShare: true });
    const question = handoffQuestion({ query, edited, sentence: planSentenceText(plan) });
    const [seed] = handoffSeeds(hydratedParts('definite-explain-edited'));

    assert.equal(edited, true);
    assert.equal(question, 'Total population in Kenya in 2022, according to 4 sources.');
    assert.deepEqual((seed.spec.definition.identity as any).entities, {
        observationAbout: ['country/KEN'],
    });
    assert.equal(handoffEdited({ editCount: 0, fromShare: false }), false);
    assert.equal(handoffEdited({ editCount: 1, fromShare: false }), true);
});

test('handoffSeeds keeps two forecasts of one phrase that differ in target year', () => {
    const [part] = hydratedParts('definite-explain-operation');
    const forecast = (target_year: number) =>
        ({ verb: 'forecast', phrase: 'by then', over: null, target_year }) as const;
    const asking = (operations: Operation[]): HydratedPart => ({
        ...part,
        part: { ...part.part!, operations },
    });
    // The same spec asked twice folds into one seed; an operation already on it is not added again.
    const [seed] = handoffSeeds([
        asking([forecast(2030)]),
        asking([forecast(2035), forecast(2030)]),
    ]);

    assert.deepEqual(
        seed.operations.map((op) => op.target_year),
        [2030, 2035],
    );
});

test('searchEventProps counts the served StatVars, else the family', () => {
    const [part] = hydratedParts('definite-single');
    const spec = part.hydratedSpec as any;
    const props = (stat_vars: unknown) =>
        searchEventProps({
            query: 'Population of Kenya',
            edited: false,
            kind: 'resolution',
            reason: null,
            parts: [{ ...part, hydratedSpec: { ...spec, stat_vars } }],
        }).resolved[0];

    assert.equal(
        props({ member_count: 486, member_count_exact: true, served_count: 12 }).statVarCount,
        12,
    );
    // An unsettled membership counts the family.
    assert.equal(
        props({ member_count: 486, member_count_exact: true, served_count: null }).statVarCount,
        486,
    );
});

test('searchEventProps fits the events cap on the largest answer the API can send', () => {
    // Six parts (the API's cap), each serving 486 StatVars over 28 places and
    // 10 long source ids, under a 2,000-character question: the Germany to
    // Kenya answer posted 61 KB when it listed them. The identity itself is
    // wide too: three set-valued measures and a named group of 193 countries.
    const [part] = hydratedParts('definite-single');
    const spec = part.hydratedSpec as any;
    const ref = (prefix: string, at: number) => `${prefix}_${'x'.repeat(140)}_${at}`;
    const members = Array.from(
        { length: 193 },
        (_, at) => `country/C${String(at).padStart(3, '0')}`,
    );
    const wide = {
        ...part,
        hydratedSpec: {
            ...spec,
            identity: {
                ...spec.identity,
                slots: ['crsPurpose', 'crsTypeOfFlow', 'nettingBasis'].map((property) => ({
                    property,
                    binding: {
                        state: 'set',
                        refs: ['A', 'B', 'C'].map((id) => `${property}${id}`),
                    },
                })),
                entities: { ...spec.identity.entities, destination: members },
            },
            entity_groups: { destination: { ref: 'grp/UN', label: 'United Nations members' } },
            stat_vars: { member_count: 486, member_count_exact: true, served_count: 486 },
            resolution: {
                ...spec.resolution,
                resolved_entities: Array.from({ length: 28 }, (_, at) => ({
                    ref: `country/C${at}`,
                })),
                resolved_sources: Array.from({ length: 10 }, (_, at) => ({
                    ref: ref('provenance/Source', at),
                })),
            },
        },
    };
    const props = searchEventProps({
        query: 'q'.repeat(2000),
        edited: true,
        kind: 'resolution',
        reason: null,
        parts: Array.from({ length: 6 }, (_, index) => ({ ...wide, index })),
    });

    assert.ok(JSON.stringify(props).length <= MAX_PROPS_BYTES);
    assert.equal(props.truncated, undefined);
    assert.equal(props.resolved[0].sources?.length, 3);
    assert.equal(props.resolved.length, 6);
    assert.equal(props.resolved[0].statVarCount, 486);
    assert.equal(props.resolved[0].entityCount, 28);
    assert.equal(props.resolved[0].entities?.destination.count, 193);
    assert.equal(props.query.length, 500);
    assert.deepEqual(props.resolved[0].measure, spec.identity.shape);
});

test('searchEventProps keeps the first three entity terms of a refused part', () => {
    const terms = ['Kenya', 'Chad', 'Mali', 'Togo', 'Peru'];
    const props = searchEventProps({
        query: 'x',
        edited: false,
        kind: 'resolution',
        reason: null,
        parts: [
            {
                index: 0,
                variableText: 'v'.repeat(300),
                part: { status: 'no_data', no_data: { reason: 'no_statvar', entity_terms: terms } },
                hydratedSpec: null,
            } as unknown as HydratedPart,
        ],
    });

    assert.deepEqual(props.refused[0].entityTerms, terms.slice(0, EVENT_SAMPLE));
    assert.equal(props.refused[0].variableText?.length, 100);
});

test('searchEventProps describes a declined answer with no parts as search.empty', () => {
    const props = searchEventProps({
        query: 'What should the next IDA replenishment prioritise?',
        edited: false,
        kind: 'declined',
        reason: 'requires_analysis',
        parts: [],
    });

    assert.deepEqual(props, {
        query: 'What should the next IDA replenishment prioritise?',
        edited: false,
        kind: 'declined',
        reason: 'requires_analysis',
        operations: [],
        specIds: [],
        measures: [],
        resolved: [],
        refused: [],
    });
    assert.equal(searchEventName(props), 'search.empty');
});

test('searchEventName counts a catalogue answer and a resolved part as search.query', () => {
    const catalogue = searchEventProps({
        query: 'What data do you have?',
        edited: false,
        kind: 'catalogue',
        reason: null,
        parts: [],
    });
    const resolved = searchEventProps({
        query: 'Top 5 donors',
        edited: false,
        kind: 'resolution',
        reason: null,
        parts: hydratedParts('definite-rank-operation'),
    });

    assert.equal(searchEventName(catalogue), 'search.query');
    assert.equal(searchEventName(resolved), 'search.query');
    assert.deepEqual(resolved.operations, ['rank']);
});

test('searchEventName counts a resolution with nothing resolved as search.empty', () => {
    const props = searchEventProps({
        query: 'ODA to Congo from France in 2022',
        edited: false,
        kind: 'resolution',
        reason: null,
        parts: hydratedParts('entity-ambiguous'),
    });

    assert.equal(searchEventName(props), 'search.empty');
    assert.equal(props.refused[0].reason, 'entity_ambiguous');
});

test('a search asks an example when it was picked as one or reruns one that was', () => {
    const cases: [Parameters<typeof searchFromExample>, boolean][] = [
        [['example', false], true],
        [['retry', true], true],
        [['retry', false], false],
        [['route_stay', true], true],
        [['route_stay', false], false],
        [['route_back', true], false],
        [['typed', true], false],
        [['permalink', true], false],
    ];

    for (const [args, expected] of cases) {
        assert.equal(searchFromExample(...args), expected, JSON.stringify(args));
    }

    // A retried example handed to Studio unedited is still the example.
    assert.equal(
        handoffFromExample({ fromExample: searchFromExample('retry', true), edited: false }),
        true,
    );
    assert.equal(handoffFromExample({ fromExample: true, edited: true }), false);
});

/** A definite part of one Spec id, as a settled run holds it. */
const partOf = (specId: string, warnings: Part['warnings'] = []): HydratedPart => {
    const [part] = hydratedParts('definite-single');
    const known = knownPart(part!.part);

    assert.ok(known?.status === 'definite');

    const spec = { ...known.spec, spec_id: specId };

    return { ...part!, part: { ...known, spec, warnings }, hydratedSpec: spec };
};

const WITHDRAWN = {
    code: 'observations_withdrawn',
    severity: 'warn',
    message: 'withdrawn',
};
const aboutGone = { ...WITHDRAWN, spec_id: 'spec_gone' };
// A warning about another dataset, such as an equivalent reading, leaves it served.
const kept = partOf('spec_kept', [aboutGone]);
const byWarning = partOf('spec_gone', [WITHDRAWN]);
const byReason = partOf('spec_gone');
byReason.hydratedSpec = {
    ...byReason.hydratedSpec!,
    observations: {
        series: [],
        total_obs: 0,
        truncated: false,
        omitted: { reason: WITHDRAWN.code, message: WITHDRAWN.message },
    },
};

test("a snapshot's captured rows show after the latest data was withdrawn, and only there", () => {
    const captured = { series: [], total_obs: 7, truncated: false };

    for (const gone of [byReason, byWarning]) {
        const saved = { ...gone, captured } as DefiniteHydratedPart;
        const preview = previewPart(saved);

        assert.equal(preview.spec.observations, captured);
        assert.equal(observationCount(preview.spec), 7);
        assert.equal(isWithdrawn(preview), false);
        // Until they land they are pending, which is not a withdrawal either.
        assert.equal(previewPart({ ...saved, captured: null }).spec.observations, null);

        // The share takes the latest version of each part, so this one stays out.
        assert.deepEqual(
            servedParts([saved, kept]).map((part) => searchSharePart(part).specId),
            ['spec_kept'],
        );
        // Without them the part has its withdrawn line.
        assert.deepEqual(withdrawnNotes([previewPart(gone as DefiniteHydratedPart)]), [
            WITHDRAWN_TEXT,
        ]);
    }
});

const v2Part = (id: string, index: number, warnings?: PartV2['warnings']): PartV2 => ({
    index,
    status: 'definite',
    dataset: datasetRef(id),
    sentence: 's',
    ...(warnings && { warnings }),
});
const v2Parts = [
    v2Part('spec_gone', 0, [{ code: WITHDRAWN.code, severity: 'warn' }]),
    // A warning about another dataset leaves the part as it is.
    v2Part('spec_kept', 1, [
        { code: WITHDRAWN.code, severity: 'warn', dataset: datasetRef('spec_gone') },
    ]),
];

const controls: [string, () => string[]][] = [
    ...[byReason, byWarning].flatMap((gone, at): [string, () => string[]][] => {
        const how = at === 0 ? 'reason' : 'warning';

        return [
            [
                `the v1 panel and share, by ${how}`,
                () => servedParts([gone, kept]).map((part) => searchSharePart(part).specId),
            ],
            [
                `the v1 Studio seeds, by ${how}`,
                () => handoffSeeds([gone, kept]).map(({ spec }) => spec.spec_id),
            ],
        ];
    }),
    [
        'the v2 share',
        () =>
            sharedVersionParts(
                v2Parts.map((part, index) => ({ index, part })),
                {},
            ).map(({ dataset }) => dataset),
    ],
    ['the v2 Studio seeds', () => handoffSeedsV2(v2Parts).map(({ dataset }) => dataset.id)],
];

test('a candidates part is not withdrawn, and each of its readings is by its own dataset', () => {
    const warnings = [aboutGone];
    const spec = (spec_id: string) => ({ spec_id });

    assert.equal(isWithdrawn({ status: 'candidates', warnings }), false);
    assert.equal(isWithdrawn({ status: 'candidates', warnings: [WITHDRAWN] }), false);
    assert.deepEqual(
        ['spec_gone', 'spec_kept'].map((id) => isWithdrawn({ warnings, spec: spec(id) })),
        [true, false],
    );
});

for (const [control, carried] of controls) {
    test(`a withdrawn part is left out of ${control}, and the part beside it is kept`, () => {
        assert.deepEqual(carried(), ['spec_kept']);
    });
}
