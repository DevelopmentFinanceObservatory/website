import type { Answer, AnswerEvent, Problem } from '../../types.ts';
import { generatedAnswers } from '../fixtureTypes.ts';

/**
 * fixtures.test.ts validates each file against the contract's Answer schema, so the cast is checked
 * there.
 */
export const generatedAnswer = (file: keyof typeof generatedAnswers): Answer =>
    generatedAnswers[file] as unknown as Answer;

export const TRACE_ID = 'trace-stream-fixture';

export const sseFrame = ({ event, data }: AnswerEvent): string =>
    `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;

export const KEEP_ALIVE = ': keep-alive\n\n';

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

export const answerTranscript = (answer: Answer): string => transcriptOf(answerEvents(answer));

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
    transcript: string;
    events: AnswerEvent[];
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

const beforeSecondPart = answerEvents(twoParts).slice(0, 3);
const errorEvents: AnswerEvent[] = [
    ...beforeSecondPart,
    { event: 'error', data: UPSTREAM_PROBLEM },
];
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

export const generatedStreams: Record<string, StreamFixture> = Object.fromEntries(
    Object.keys(generatedAnswers).map((file) => [
        file,
        answered(generatedAnswer(file as keyof typeof generatedAnswers)),
    ]),
);
