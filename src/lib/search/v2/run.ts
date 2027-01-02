/**
 * A v2 search run as state, with no React: the reducer useSearchRunV2 drives,
 * the selectors a view reads, and the requests each action sends.
 *
 * A run moves `idle` → `interpreting` (the request is out; `accepted` names
 * the release) → `interpreted` (`interpretation` gave every part's question
 * and, when asked for, the Studio route; `part` events fill the parts) →
 * `answered` (`result`, the answer) or `failed` (an `error` problem, a
 * non-2xx problem, or a stream that gave neither). The Studio route is read
 * from `interpretation`, so the page can offer the Studio, or move to it,
 * before any part arrives; the answer's own `route` replaces it.
 *
 * A part is changed in place by an action on its index: `dataset` asks
 * route 4 for a dataset's described part (`{"base": id}`), `edit` posts
 * the edit to route 5 (`POST /v2/datasets`), then asks route 4 for the
 * stored dataset's part the same way, and `ask` sends route 4 a part's own
 * one-part request, such as a choice of the place a name meant. The part an
 * action answers is kept for its index (`answered`) and shows in place of
 * the answer's part there (shownParts); every other part stays as it is. A
 * later action on the same index that fails leaves that part showing. A
 * question, or an ask that is not one part's (askChangesPart), is a new run
 * of route 4.
 *
 * A definite part carries its latest reading in its `preview` object. Its
 * rows are read only when the reader asks (useSearchRunV2's `preview`): the
 * dataset's stored version (route 8), then the first page of its rows
 * (route 11 with `format=json`). Previews are keyed by dataset id.
 *
 * No DOM or Node dependency, so `node --test` imports it directly.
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
    VersionSummary,
} from './types.ts';

export type RunPhase = 'idle' | 'interpreting' | 'interpreted' | 'answered' | 'failed';

/** Why a run, an action or a read failed: the problem the API sent, or a
 *  failure with no problem: a stream cut or stalled, a body the page cannot
 *  read (with the HTTP status when there was one), a version still building
 *  when a preview asked for it, a read past its deadline, or a transport
 *  error. */
export type RunFailure =
    | { kind: 'problem'; problem: Problem; status: number | null }
    | {
          kind: 'transport';
          code: AnswerStreamFailure | 'building' | 'timeout' | 'network';
          message: string;
          status?: number;
      };

/**
 * Whether the reader may send a failed request again as it was: a problem
 * says so by its `action`, `retry` (`fix` and `stop` are not sent again as
 * they were), and a failure with no problem, a cut stream or a network
 * error, may be retried. A spent allowance is back only after its
 * `retry_after`, an hour or a day.
 */
export const canRetry = (failure: RunFailure): boolean =>
    failure.kind !== 'problem' ||
    (failure.problem.action === 'retry' && failure.problem.code !== 'allowance_exhausted');

/** Whether asking again cannot help: the problem's `action` is `stop`. */
export const isFinal = (failure: RunFailure): boolean =>
    failure.kind === 'problem' && failure.problem.action === 'stop';

/** Whether the reader may ask for a preview again: always but for withdrawn
 *  data and a spent allowance. A new ask starts at the dataset's latest version (route 8), so one
 *  refused for an expired or replaced version can succeed. */
export const canRetryPreview = (failure: RunFailure): boolean =>
    failure.kind !== 'problem' ||
    ![VERSION_WITHDRAWN, 'allowance_exhausted'].includes(failure.problem.code);

/** The dataset route 5 stored for an edit: the members this module reads. */
export type StoredDataset = { id?: SpecId; sentence?: string };

/** What an action on one part's index does: describe a dataset, post an
 *  edit, or ask route 4 the part's own request. */
export type PartActionKind = 'dataset' | 'edit' | 'ask';

/** The latest action on one part's index, and where it got to. */
export type PartAction =
    | { phase: 'loading'; kind: 'dataset'; dataset: SpecId }
    | { phase: 'loading'; kind: 'edit'; stored: StoredDataset | null }
    | { phase: 'loading'; kind: 'ask'; request: AnswerRequest }
    | { phase: 'answered'; kind: PartActionKind; part: Part }
    | { phase: 'failed'; kind: PartActionKind; failure: RunFailure };

/** A definite part's preview rows, by dataset id. A ready preview names its
 *  version and the dataset the version's facts name, which differs from the
 *  key for a mapped id. */
export type PreviewRows =
    | { phase: 'loading' }
    | {
          phase: 'ready';
          version: string;
          dataset: SpecId;
          rows: RowPage;
          summary: VersionSummary;
      }
    | { phase: 'failed'; failure: RunFailure };

export type RunState = {
    phase: RunPhase;
    /** The answer or edited-link restore request for this run. */
    request: AnswerStreamRequest | null;
    stream: AnswerStreamState;
    answer: Answer | null;
    failure: RunFailure | null;
    /** The Studio route, from `interpretation` and then the answer. */
    route: Route | null;
    /** The latest action by part index. */
    actions: Record<number, PartAction>;
    /** The last part an action answered, by part index. A later action that
     *  is loading or failed leaves it in place. */
    answered: Record<number, Part>;
    /** Preview rows by dataset id. */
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
          summary: VersionSummary;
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

/** The action at `index`, when it is still loading. A late answer for an
 *  action that has failed or been replaced has no loading action to land on. */
const loadingAction = (state: RunState, index: number) => {
    const action = state.actions[index];

    return action?.phase === 'loading' ? action : null;
};

/** `state` after `event`. A settled run ignores further stream events. */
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
            // A stream's outcome carries the state its events built; a JSON
            // or non-2xx response had no events and keeps what is here.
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
                        summary: event.summary,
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

/** A part as the page shows it, at its index in the answer. */
export type ShownPart = { index: number; part: Part };

/**
 * The parts to show: the answer's, or the stream's while it runs, each
 * replaced by the last part an action answered for its index. The
 * replacing part is route 4's own one-part answer, kept as sent.
 */
export const shownParts = (state: RunState): ShownPart[] => {
    const parts = state.answer?.parts ?? state.stream.parts;

    return parts.map((part) => ({
        index: part.index,
        part: state.answered[part.index] ?? part,
    }));
};

/** Whether an action has changed any part of the run's answer. */
export const isEdited = (state: RunState): boolean => Object.keys(state.answered).length > 0;

/**
 * Whether an ask changes one part in place: a dataset's described part
 * (`{"base": id}`) or a one-part `parts` request, such as the re-ask that
 * settles which place a name meant. A question, or a request of several
 * parts, asks for a new answer.
 */
export const askChangesPart = (request: AnswerRequest): boolean =>
    request.base !== undefined || request.parts?.length === 1;

/** The datasets of the definite parts among `parts`, each once, in order. */
export const definiteDatasets = (parts: readonly Part[]): SpecId[] => [
    ...new Set(parts.flatMap((part) => (part.status === 'definite' ? [part.dataset.id] : []))),
];

/**
 * What the page does with a run's Studio route: move the reader to Studio on
 * `auto`, unless a guest has no free prompt left (`out_of_prompts`, as on
 * v1: src/lib/search/studioRoute.ts), and offer it on any other mode. Read
 * from `interpretation`, so it holds before any part arrives.
 */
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

/**
 * Whether the page starts an automatic move to Studio: the route says `auto`
 * (routeMoveV2) and route 4 has sent `interpretation`, so the move starts
 * before any part arrives and while the answer is still being read. A run
 * that failed does not move.
 */
export const moveArmed = (phase: RunPhase, move: RouteMove | null): boolean =>
    move === 'auto' && (phase === 'interpreted' || phase === 'answered');

/** Route 4's body for a typed question; `route` asks for the Studio route. */
export const questionRequest = (
    question: string,
    { studioRouting }: { studioRouting: boolean },
): AnswerQuestionRequest => (studioRouting ? { question, route: true } : { question });

/** Route 4's body for a dataset's described part. */
export const datasetRequest = (dataset: SpecId): AnswerBaseRequest => ({ base: dataset });
