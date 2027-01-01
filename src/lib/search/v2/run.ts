/**
 * A v2 search run as state, with no React: a reducer, its selectors, and the requests each action
 * sends.
 * The Studio route is read from `interpretation`, so the page can offer or start the move to Studio
 * before any part arrives. The answer's `route` replaces it.
 * An action changes the part at its index in place, and the part it answers is kept in `answered`.
 * A later action on that index that fails leaves that part showing. A question, or an ask that is
 * not one part's, starts a new run.
 * Preview rows are read only when the reader asks.
 * No DOM or Node dependency, so `node --test` imports this module directly.
 */

import type { RouteMove } from '../studioRoute.ts';
import { VERSION_WITHDRAWN } from '../withdrawn.ts';

import {
    type AnswerStreamFailure,
    type AnswerStreamOutcome,
    type AnswerStreamRequest,
    type AnswerStreamState,
    applyAnswerEvent,
    EMPTY_STREAM_STATE,
} from './stream.ts';
import type {
    Answer,
    AnswerBaseRequest,
    AnswerEvent,
    AnswerQuestionRequest,
    AnswerRequest,
    Part,
    Problem,
    Route,
    RowPage,
    SpecId,
} from './types.ts';

export type RunPhase = 'idle' | 'interpreting' | 'interpreted' | 'answered' | 'failed';

export type RunFailure =
    | { kind: 'problem'; problem: Problem; status: number | null }
    | {
          kind: 'transport';
          code: AnswerStreamFailure | 'building' | 'timeout' | 'network';
          message: string;
          status?: number;
      };

/** Whether the reader may send a failed request again as it was: a problem's `action` must be
 *  `retry`, and a failure with no problem always may be. A spent allowance may not, since it is
 *  back only after its `retry_after`, an hour or a day. */
export const canRetry = (failure: RunFailure): boolean =>
    failure.kind !== 'problem' ||
    (failure.problem.action === 'retry' && failure.problem.code !== 'allowance_exhausted');

export const isFinal = (failure: RunFailure): boolean =>
    failure.kind === 'problem' && failure.problem.action === 'stop';

/** Always but for withdrawn data and a spent allowance. A new ask starts at the dataset's latest
 *  version, so one refused for an expired or replaced version can succeed. */
export const canRetryPreview = (failure: RunFailure): boolean =>
    failure.kind !== 'problem' ||
    ![VERSION_WITHDRAWN, 'allowance_exhausted'].includes(failure.problem.code);

export type StoredDataset = { id?: SpecId; sentence?: string };

export type PartActionKind = 'dataset' | 'edit' | 'ask';

export type PartAction =
    | { phase: 'loading'; kind: 'dataset'; dataset: SpecId }
    | { phase: 'loading'; kind: 'edit'; stored: StoredDataset | null }
    | { phase: 'loading'; kind: 'ask'; request: AnswerRequest }
    | { phase: 'answered'; kind: PartActionKind; part: Part }
    | { phase: 'failed'; kind: PartActionKind; failure: RunFailure };

/** `dataset` is the one the version's facts name, which differs from the key for a mapped id. */
export type PreviewRows =
    | { phase: 'loading' }
    | { phase: 'ready'; version: string; dataset: SpecId; rows: RowPage }
    | { phase: 'failed'; failure: RunFailure };

export type RunState = {
    phase: RunPhase;
    request: AnswerStreamRequest | null;
    stream: AnswerStreamState;
    answer: Answer | null;
    failure: RunFailure | null;
    route: Route | null;
    actions: Record<number, PartAction>;
    /** The last part an action answered, by part index. A later action that is loading or failed
     *  leaves it in place. */
    answered: Record<number, Part>;
    previews: Record<SpecId, PreviewRows>;
};

export const IDLE_RUN: RunState = {
    phase: 'idle',
    request: null,
    stream: EMPTY_STREAM_STATE,
    answer: null,
    failure: null,
    route: null,
    actions: {},
    answered: {},
    previews: {},
};

export type RunEvent =
    | { type: 'start'; request: AnswerStreamRequest }
    | { type: 'event'; event: AnswerEvent }
    | { type: 'outcome'; outcome: AnswerStreamOutcome }
    | { type: 'failed'; failure: RunFailure }
    | { type: 'reset' }
    | { type: 'partDataset'; index: number; dataset: SpecId }
    | { type: 'partEdit'; index: number }
    | { type: 'partAsk'; index: number; request: AnswerRequest }
    | { type: 'partStored'; index: number; stored: StoredDataset }
    | { type: 'partAnswered'; index: number; part: Part }
    | { type: 'partFailed'; index: number; failure: RunFailure }
    | { type: 'previewStart'; dataset: SpecId }
    | { type: 'previewCleared'; dataset: SpecId }
    | {
          type: 'previewReady';
          dataset: SpecId;
          version: string;
          versionDataset: SpecId;
          rows: RowPage;
      }
    | { type: 'previewFailed'; dataset: SpecId; failure: RunFailure };

const answered = (state: RunState, answer: Answer): RunState => ({
    ...state,
    phase: 'answered',
    answer,
    route: answer.route ?? state.route,
});

const problemFailure = (problem: Problem, status: number | null): RunFailure => ({
    kind: 'problem',
    problem,
    status,
});

const withAction = (state: RunState, index: number, action: PartAction): RunState => ({
    ...state,
    actions: { ...state.actions, [index]: action },
});

/** A late answer for an action that has failed or been replaced has no loading action to land on. */
const loadingAction = (state: RunState, index: number) => {
    const action = state.actions[index];

    return action?.phase === 'loading' ? action : null;
};

export const runReducer = (state: RunState, event: RunEvent): RunState => {
    switch (event.type) {
        case 'start':
            return { ...IDLE_RUN, phase: 'interpreting', request: event.request };
        case 'reset':
            return IDLE_RUN;
        case 'event': {
            if (state.phase !== 'interpreting' && state.phase !== 'interpreted') {
                return state;
            }

            const stream = applyAnswerEvent(state.stream, event.event);
            const next = { ...state, stream };

            switch (event.event.event) {
                case 'accepted':
                case 'part':
                    return next;
                case 'interpretation':
                    return {
                        ...next,
                        phase: 'interpreted',
                        route: event.event.data.route ?? state.route,
                    };
                case 'result':
                    return answered(next, event.event.data);
                case 'error':
                    return {
                        ...next,
                        phase: 'failed',
                        failure: problemFailure(event.event.data, event.event.data.status ?? null),
                    };
            }
        }
        case 'outcome': {
            if (state.phase !== 'interpreting' && state.phase !== 'interpreted') {
                return state;
            }

            const { outcome } = event;
            const stream =
                outcome.state.accepted || outcome.state.interpretation
                    ? outcome.state
                    : state.stream;

            return outcome.kind === 'answer'
                ? answered({ ...state, stream }, outcome.answer)
                : {
                      ...state,
                      stream,
                      phase: 'failed',
                      failure: problemFailure(outcome.problem, outcome.status),
                  };
        }
        case 'failed':
            return state.phase === 'interpreting' || state.phase === 'interpreted'
                ? { ...state, phase: 'failed', failure: event.failure }
                : state;
        case 'partDataset':
            return withAction(state, event.index, {
                phase: 'loading',
                kind: 'dataset',
                dataset: event.dataset,
            });
        case 'partEdit':
            return withAction(state, event.index, { phase: 'loading', kind: 'edit', stored: null });
        case 'partAsk':
            return withAction(state, event.index, {
                phase: 'loading',
                kind: 'ask',
                request: event.request,
            });
        case 'partStored': {
            const action = loadingAction(state, event.index);

            return action?.kind === 'edit'
                ? withAction(state, event.index, { ...action, stored: event.stored })
                : state;
        }
        case 'partAnswered': {
            const action = loadingAction(state, event.index);

            return action
                ? {
                      ...withAction(state, event.index, {
                          phase: 'answered',
                          kind: action.kind,
                          part: event.part,
                      }),
                      answered: { ...state.answered, [event.index]: event.part },
                  }
                : state;
        }
        case 'partFailed': {
            const action = loadingAction(state, event.index);

            return action
                ? withAction(state, event.index, {
                      phase: 'failed',
                      kind: action.kind,
                      failure: event.failure,
                  })
                : state;
        }
        case 'previewStart':
            return {
                ...state,
                previews: { ...state.previews, [event.dataset]: { phase: 'loading' } },
            };
        case 'previewCleared': {
            const previews = { ...state.previews };

            delete previews[event.dataset];

            return { ...state, previews };
        }
        case 'previewReady':
            return {
                ...state,
                previews: {
                    ...state.previews,
                    [event.dataset]: {
                        phase: 'ready',
                        version: event.version,
                        dataset: event.versionDataset,
                        rows: event.rows,
                    },
                },
            };
        case 'previewFailed':
            return {
                ...state,
                previews: {
                    ...state.previews,
                    [event.dataset]: { phase: 'failed', failure: event.failure },
                },
            };
    }
};

export type ShownPart = { index: number; part: Part };

/** Each part is replaced by the last one an action answered for its index, kept as route 4 sent it. */
export const shownParts = (state: RunState): ShownPart[] => {
    const parts = state.answer?.parts ?? state.stream.parts;

    return parts.map((part) => ({
        index: part.index,
        part: state.answered[part.index] ?? part,
    }));
};

export const isEdited = (state: RunState): boolean => Object.keys(state.answered).length > 0;

/** A dataset's described part, or a one-part request such as the re-ask that settles which place a
 *  name meant, changes one part in place. Anything else asks for a new answer. */
export const askChangesPart = (request: AnswerRequest): boolean =>
    request.base !== undefined || request.parts?.length === 1;

export const routeMoveV2 = (
    route: Route | null,
    { guestOutOfPrompts }: { guestOutOfPrompts: boolean },
): RouteMove | null => {
    if (!route) {
        return null;
    }

    if (route.mode !== 'auto') {
        return 'offer';
    }

    return guestOutOfPrompts ? 'out_of_prompts' : 'auto';
};

/** True for an `auto` move from `interpretation` on, so the move starts while the answer is still
 *  being read. A failed run does not move. */
export const moveArmed = (phase: RunPhase, move: RouteMove | null): boolean =>
    move === 'auto' && (phase === 'interpreted' || phase === 'answered');

export const questionRequest = (
    question: string,
    { studioRouting }: { studioRouting: boolean },
): AnswerQuestionRequest => (studioRouting ? { question, route: true } : { question });

export const datasetRequest = (dataset: SpecId): AnswerBaseRequest => ({ base: dataset });
