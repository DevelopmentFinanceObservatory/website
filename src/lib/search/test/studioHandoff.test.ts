/**
 * `studioHandoff.ts`: the question and seeds a Studio action hands over,
 * and Studio's URL for them.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { datasetRef } from '../../test/contractBodies.ts';
import {
    handoffFromExample,
    handoffQuestion,
    handoffSeedsV2,
    handoffTargetV2,
    handoffVia,
    searchFromExample,
    studioHref,
} from '../studioHandoff.ts';
import type { AnswerStep, Part } from '../v2/types.ts';
import { sharedVersionParts } from '../v2/versionOpen.ts';
import { isWithdrawn, WITHDRAWN_CODE } from '../withdrawn.ts';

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

const KENYA_ID = `spec_${'a'.repeat(32)}`;
const GHANA_ID = `spec_${'b'.repeat(32)}`;

const definiteV2 = (id: string, steps?: AnswerStep[]): Part => ({
    index: 0,
    status: 'definite',
    dataset: { id, href: `/v2/datasets/${id}` },
    sentence: 'Aid to Kenya',
    ...(steps && { steps }),
});

test("handoffSeedsV2 hands over each definite part's dataset and the steps Studio reads", () => {
    const parts: Part[] = [
        definiteV2(KENYA_ID, [
            { verb: 'rank', phrase: 'top 5 donors', over: 'origin' },
            { verb: 'growth', phrase: 'change since 2015', over: null },
            // A verb, an axis, a phrase or a period Studio's wire does not take stays out.
            { verb: 'tally', phrase: 'tally them' },
            { verb: 'rank', phrase: 'top regions', over: 'region' },
            { verb: 'rank' } as AnswerStep,
            { verb: 'rank', phrase: 'top 3', period: 2030 },
        ]),
        { index: 1, status: 'unsupported', refusal: { code: 'x', action: 'stop' } } as Part,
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

const v2Part = (id: string, index: number, warnings?: Part['warnings']): Part => ({
    index,
    status: 'definite',
    dataset: datasetRef(id),
    sentence: 's',
    ...(warnings && { warnings }),
});
const v2Parts = [
    v2Part('spec_gone', 0, [{ code: WITHDRAWN_CODE, severity: 'warn' }]),
    // A warning about another dataset leaves the part as it is.
    v2Part('spec_kept', 1, [
        { code: WITHDRAWN_CODE, severity: 'warn', dataset: datasetRef('spec_gone') },
    ]),
];

const controls: [string, () => string[]][] = [
    [
        'the share',
        () =>
            sharedVersionParts(
                v2Parts.map((part, index) => ({ index, part })),
                {},
            ).map(({ dataset }) => dataset),
    ],
    ['the Studio seeds', () => handoffSeedsV2(v2Parts).map(({ dataset }) => dataset.id)],
];

test('a candidates part is not withdrawn, and each of its readings is by its own dataset', () => {
    const own = { code: WITHDRAWN_CODE };
    const warnings = [{ ...own, dataset: datasetRef('spec_gone') }];

    assert.equal(isWithdrawn({ status: 'candidates', warnings }), false);
    assert.equal(isWithdrawn({ status: 'candidates', warnings: [own] }), false);
    assert.deepEqual(
        ['spec_gone', 'spec_kept'].map((id) => isWithdrawn({ warnings, dataset: datasetRef(id) })),
        [true, false],
    );
});

for (const [control, carried] of controls) {
    test(`a withdrawn part is left out of ${control}, and the part beside it is kept`, () => {
        assert.deepEqual(carried(), ['spec_kept']);
    });
}
