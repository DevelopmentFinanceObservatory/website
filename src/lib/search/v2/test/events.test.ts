/**
 * postTrackerV2 (events.ts): the one terminal event a post ends on, and the
 * `hidden` abandon before it. The abandonment query in docs/analytics.md rests
 * on both.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { type PostEventNameV2, postTrackerV2 } from '../events.ts';

const TRACE = 'trace-1';
const SETTLED = {
    answer: { status: 'no_data' },
    parts: [],
    traceId: TRACE,
} as const;
const FAILED = { code: null, status: 503, traceId: TRACE };

/** A tracker over a clock the test moves, and the events it sent. */
const tracked = (post = 0) => {
    const sent: { name: PostEventNameV2; props: Record<string, unknown>; page: string }[] = [];
    let clock = 1000;
    const tracker = postTrackerV2(
        {
            searchId: 'search-1',
            post,
            source: 'example',
            editKind: post > 0 ? 'slot' : null,
            query: 'ODA to Kenya',
            page: '/data',
        },
        { emit: (name, props, page) => sent.push({ name, props, page }), now: () => clock },
    );

    return {
        tracker,
        sent,
        advance: (ms: number) => {
            clock += ms;
        },
    };
};

type Tracker = ReturnType<typeof tracked>['tracker'];

const TERMINAL: [PostEventNameV2, number, (tracker: Tracker) => void][] = [
    ['search.empty', 0, (tracker) => tracker.settle(SETTLED)],
    ['search.edit', 2, (tracker) => tracker.settle(SETTLED)],
    ['search.error', 0, (tracker) => tracker.fail(FAILED)],
    ['search.abandon', 0, (tracker) => tracker.abandon('superseded', TRACE)],
];

test('a post sends one terminal event, the first it is asked for, and no hidden abandon after it', () => {
    for (const [name, post, end] of TERMINAL) {
        const { tracker, sent } = tracked(post);

        end(tracker);
        tracker.settle(SETTLED);
        tracker.fail(FAILED);
        tracker.abandon('left', TRACE);
        tracker.hide(TRACE);

        assert.deepEqual(
            sent.map((event) => [event.name, event.page, event.props.hidden]),
            [[name, '/data', undefined]],
        );
        assert.equal(tracker.ended, true);
    }
});

test('a hidden post sends one hidden abandon and marks its later terminal event', () => {
    for (const [name, post, end] of TERMINAL) {
        const { tracker, sent, advance } = tracked(post);

        advance(400);
        tracker.hide(null);
        tracker.hide(null);
        assert.equal(tracker.ended, false);
        advance(600);
        end(tracker);

        assert.deepEqual(
            sent.map((event) => [event.name, event.props.ms, event.props.hidden]),
            [
                ['search.abandon', 400, undefined],
                [name, 1000, true],
            ],
        );
        assert.equal(sent[0]!.props.reason, 'hidden');
        // The query pairs a hidden abandon with its terminal event on these two.
        assert.deepEqual(
            sent.map(({ props }) => [props.searchId, props.post]),
            Array(2).fill(['search-1', post]),
        );
    }
});

test('an abandon carries its reason, its trace and no step', () => {
    for (const reason of ['superseded', 'reset', 'left'] as const) {
        const { tracker, sent } = tracked(1);

        tracker.abandon(reason, TRACE);

        const { props } = sent[0]!;

        assert.deepEqual([props.reason, props.step, props.traceId], [reason, null, TRACE]);
    }
});
