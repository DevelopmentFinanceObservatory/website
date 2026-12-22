/**
 * Route 4 stream transcripts, built from the generated v2 answers
 * (./generated, through ../fixtureTypes.ts) so they follow the answers when
 * the generator rewrites them.
 *
 * answerTranscript gives the stream of a whole answer: `accepted`,
 * `interpretation` with each part's question, each part in index order, then
 * `result`, the answer itself. streamFixtures adds the cases a reader must
 * handle: a mixed answer, a declined one, an `error` after one part, a stream
 * cut with no `result` or `error`, and keep-alive comments between events.
 * stream.test.ts checks every event's data against the contract's schema.
 */

import type { Answer, AnswerEvent, Problem } from '../../types.ts';
import { generatedAnswers } from '../fixtureTypes.ts';

/** A generated answer by its file name. fixtures.test.ts validates each
 *  against the contract's Answer schema, so the cast is checked there. */
export const generatedAnswer = (file: keyof typeof generatedAnswers): Answer =>
    generatedAnswers[file] as unknown as Answer;

export const TRACE_ID = 'trace-stream-fixture';

/** One SSE frame for `event`. */
export const sseFrame = ({ event, data }: AnswerEvent): string =>
    `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;

/** The comment route 4 sends every 15 s to keep the connection open. */
export const KEEP_ALIVE = ': keep-alive\n\n';

/** The events of `answer`'s stream, `result` last. */
export const answerEvents = (answer: Answer): AnswerEvent[] => [
    { event: 'accepted', data: { release: answer.release, trace_id: TRACE_ID } },
    {
        event: 'interpretation',
        data: {
            parts: answer.parts.map((part) => ({
                index: part.index,
                question: part.question ?? answer.question,
            })),
        },
    },
    ...answer.parts.map((part): AnswerEvent => ({ event: 'part', data: part })),
    { event: 'result', data: answer },
];

export const transcriptOf = (events: readonly AnswerEvent[]): string =>
    events.map(sseFrame).join('');

/** The whole stream of `answer`. */
export const answerTranscript = (answer: Answer): string => transcriptOf(answerEvents(answer));

/** The problem an `error` event carries when the answer's observation read
 *  fails after the first part. */
export const UPSTREAM_PROBLEM: Problem = {
    type: 'https://docs.developmentfinance.org/codes/upstream_unavailable',
    title: 'Upstream unavailable',
    status: 503,
    detail: 'The observation read did not answer.',
    code: 'upstream_unavailable',
    action: 'retry',
    retry_after: 5,
    trace_id: TRACE_ID,
};

export type StreamFixture = {
    /** The bytes route 4 sends. */
    transcript: string;
    /** The events a reader gets, in order. */
    events: AnswerEvent[];
    /** How the stream ends: its answer, its problem, or cut before either. */
    ends:
        | { kind: 'answer'; answer: Answer }
        | { kind: 'problem'; problem: Problem }
        | { kind: 'cut' };
};

const answered = (answer: Answer): StreamFixture => {
    const events = answerEvents(answer);

    return { transcript: transcriptOf(events), events, ends: { kind: 'answer', answer } };
};

const mixed = generatedAnswer('two-part-ambiguous.twoPartAmbiguous.json');
const declined = generatedAnswer('declined-out-of-scope.declinedOutOfScope.json');
const twoParts = generatedAnswer('served-options.servedMulti.json');
const single = generatedAnswer('definite-single.definiteSingle.json');

// `accepted`, `interpretation` and the first part of a two-part answer.
const beforeSecondPart = answerEvents(twoParts).slice(0, 3);
const errorEvents: AnswerEvent[] = [
    ...beforeSecondPart,
    { event: 'error', data: UPSTREAM_PROBLEM },
];
// The single answer's stream without `result`, then half a frame.
const cutEvents = answerEvents(single).slice(0, -1);
const keepAliveEvents = answerEvents(single);

export const streamFixtures = {
    mixed: answered(mixed),
    declined: answered(declined),
    errorAfterOnePart: {
        transcript: transcriptOf(errorEvents),
        events: errorEvents,
        ends: { kind: 'problem', problem: UPSTREAM_PROBLEM },
    },
    cut: {
        transcript: `${transcriptOf(cutEvents)}event: result\ndata: {"release":`,
        events: cutEvents,
        ends: { kind: 'cut' },
    },
    keepAlive: {
        transcript: `${KEEP_ALIVE}${keepAliveEvents.map((event) => `${sseFrame(event)}${KEEP_ALIVE}`).join('')}`,
        events: keepAliveEvents,
        ends: { kind: 'answer', answer: single },
    },
} satisfies Record<string, StreamFixture>;

/** The whole stream of every generated answer, by file name. */
export const generatedStreams: Record<string, StreamFixture> = Object.fromEntries(
    Object.keys(generatedAnswers).map((file) => [
        file,
        answered(generatedAnswer(file as keyof typeof generatedAnswers)),
    ]),
);
