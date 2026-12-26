/* eslint-disable @typescript-eslint/no-explicit-any -- the method fixtures preserve the unnormalised wire response */
import assert from 'node:assert/strict';
import test from 'node:test';

import { statingTokenIndex } from '../departures.ts';
import { METHOD_REF, refineItems, refineKey } from '../refineMenu.ts';
import type { SentenceToken } from '../types.ts';
import { ANY_METHOD_LABEL, methodPicker, NO_METHOD_LABEL } from '../view.ts';
import { methodBound, methodUnbound } from './fixtures/index.ts';
import { noMethodBody } from './fixtures/no-method.ts';
import { servedAnswer } from './fixtures/served-answer.ts';

/** `body` with the byline method token dfo-apis states while the identity
 *  binds a method: " · " and the token after the source token, before the
 *  byline's closing full stop. */
const withMethodToken = (body: unknown, text: string): any => {
    const withToken: any = structuredClone(body);
    const plan: SentenceToken[] = withToken.sentence_plan;
    const stop = plan.findLastIndex(
        (token) => token.segment === 'byline' && token.kind === 'text' && token.text === '.',
    );
    const token: SentenceToken = {
        kind: 'slot',
        text,
        axis: 'method',
        segment: 'byline',
        binding_ref: METHOD_REF,
        entity_refs: [],
        states: [METHOD_REF],
    };

    assert.equal(plan[stop - 1]?.axis, 'source', 'the source token closes the byline');
    plan.splice(stop, 0, { kind: 'text', text: ' · ', segment: 'byline', states: [] }, token);

    return withToken;
};

/** The unbound fixture's wire body whose only method option is the one its
 *  series serve, `Estimated`. */
const singleMethodBody = (): any => {
    const body: any = structuredClone(methodUnbound);
    const spec = body.parts[0].spec;
    const estimated = { ref: 'Estimated', label: 'Estimated' };

    for (const series of spec.resolved.observations.series) {
        series.facet.measurementMethod = estimated;
    }
    spec.resolved.facets.measurementMethod = { basis: 'fallback', ...estimated };
    spec.resolved.facet_options = spec.resolved.facet_options.map((entry: any) =>
        entry.axis === 'measurementMethod'
            ? {
                  ...entry,
                  options: [
                      {
                          value: {
                              ref: { ref: 'Estimated', label: 'Estimated' },
                              value_kind: 'enum_value',
                          },
                      },
                  ],
              }
            : entry,
    );

    return body;
};

/** What the page offers for the method of `body`'s one part: the Refine
 *  method entry's current value and checked choice, and the byline token
 *  stating "method:" with the choice its menu checks. */
const methodOffer = (body: unknown) => {
    const answer = servedAnswer(body);
    const [part] = answer.parts;
    const entry = refineItems({ ...answer, entityOptionsBySpec: {} }).find(
        (item) => item.key === refineKey(0, METHOD_REF),
    );
    const at = statingTokenIndex(answer.plan, answer.partCount, 0, METHOD_REF);
    const checked = (choices: { label: string; checked: boolean }[] | undefined) =>
        choices?.filter((choice) => choice.checked).map((choice) => choice.label);

    return {
        refine:
            entry?.kind === 'facet'
                ? { current: entry.current, checked: checked(entry.picker.choices) }
                : null,
        token:
            at === -1
                ? null
                : {
                      text: answer.plan[at].text,
                      checked: checked(methodPicker(part.spec)?.choices),
                  },
    };
};

test('the method is a Refine entry while unbound and a byline token while bound', () => {
    const cases: [string, unknown, ReturnType<typeof methodOffer>][] = [
        // Estimated beside the facets that state no method.
        [
            'unbound, two methods',
            noMethodBody(),
            { refine: { current: null, checked: [ANY_METHOD_LABEL] }, token: null },
        ],
        [
            'bound',
            withMethodToken(methodBound, 'MOSPI Provisional Estimates'),
            {
                refine: null,
                token: {
                    text: 'MOSPI Provisional Estimates',
                    checked: ['MOSPI Provisional Estimates'],
                },
            },
        ],
        [
            'bound to no stated method',
            withMethodToken(
                noMethodBody({ measurementMethod: { state: 'value', ref: null } }),
                'no stated method',
            ),
            { refine: null, token: { text: 'no stated method', checked: [NO_METHOD_LABEL] } },
        ],
        // The answer already serves the only method on offer.
        ['unbound, one method', singleMethodBody(), { refine: null, token: null }],
    ];

    for (const [name, body, offer] of cases) {
        assert.deepEqual(methodOffer(body), offer, name);
    }
});

test('a bound method no token states is a Refine entry naming it', () => {
    assert.deepEqual(methodOffer(methodBound), {
        refine: {
            current: 'MOSPI Provisional Estimates',
            checked: ['MOSPI Provisional Estimates'],
        },
        token: null,
    });
});
