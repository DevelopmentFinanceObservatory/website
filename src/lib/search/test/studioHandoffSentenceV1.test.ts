/* eslint-disable @typescript-eslint/no-explicit-any -- these cases read the wire seed definitions */
import assert from 'node:assert/strict';
import test from 'node:test';

import { searchEventProps } from '../searchEvents.ts';
import { planSentenceText } from '../sentencePlan.ts';
import { handoffEdited, handoffQuestion, handoffSeeds } from '../studioHandoff.ts';
import type { SentenceToken } from '../types.ts';
import { fixtures } from './fixtures/index.ts';
import { resolution } from './fixtures/resolution.ts';
import { hydratedParts, wireSpecOf } from './fixtures/studio-handoff.ts';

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
