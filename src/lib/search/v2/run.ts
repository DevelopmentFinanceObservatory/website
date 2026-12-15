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
 * route 4 for a dataset's described part (`{"base": id}`), and `edit` posts
 * the edit to route 5 (`POST /v2/datasets`), then asks route 4 for the
 * stored dataset's part the same way. The answered part shows in place of
 * the answer's part at that index (shownParts). `ask` is a new run of
 * route 4 with the alternative's own request.
 *
 * A definite part carries its latest reading in its `preview` object. Its
 * rows are read only when the reader asks (useSearchRunV2's `preview`): the
 * dataset's stored version (route 8), then the first page of its rows
 * (route 11 with `format=json`). Previews are keyed by dataset id.
 *
 * No DOM or Node dependency, so `node --test` imports it directly.
 */

import type { RouteMove } from '../studioRoute.ts';

import {
    type AnswerStreamFailure,
    type AnswerStreamOutcome,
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
    SpecId,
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

/** The dataset route 5 stored for an edit: the members this module reads. */
export type StoredDataset = { id?: SpecId; sentence?: string };

/** An action on one part's index, and where it got to. */
export type PartAction =
    | { phase: 'loading'; kind: 'dataset'; dataset: SpecId }
    | { phase: 'loading'; kind: 'edit'; stored: StoredDataset | null }
    | { phase: 'answered'; kind: 'dataset' | 'edit'; part: Part }
    | { phase: 'failed'; kind: 'dataset' | 'edit'; failure: RunFailure };

/** One page of a version's rows (route 11, `format=json`). */
export type RowPage = { items: Record<string, unknown>[]; next_page_token?: string };

/** A definite part's preview rows, by dataset id. */
export type PreviewRows =
    | { phase: 'loading' }
    | { phase: 'ready'; version: string; rows: RowPage }
    | { phase: 'failed'; failure: RunFailure };

export type RunState = {
    phase: RunPhase;
    /** The route 4 body of this run. */
    request: AnswerRequest | null;
    stream: AnswerStreamState;
    answer: Answer | null;
    failure: RunFailure | null;
    /** The Studio route, from `interpretation` and then the answer. */
    route: Route | null;
    /** Actions by part index. */
    actions: Record<number, PartAction>;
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
    previews: {},
};

export type RunEvent =
    | { type: 'start'; request: AnswerRequest }
    | { type: 'event'; event: AnswerEvent }
    | { type: 'outcome'; outcome: AnswerStreamOutcome }
    | { type: 'failed'; failure: RunFailure }
    | { type: 'reset' }
    | { type: 'partDataset'; index: number; dataset: SpecId }
    | { type: 'partEdit'; index: number }
    | { type: 'partStored'; index: number; stored: StoredDataset }
    | { type: 'partAnswered'; index: number; part: Part }
    | { type: 'partFailed'; index: number; failure: RunFailure }
    | { type: 'previewStart'; dataset: SpecId }
    | { type: 'previewCleared'; dataset: SpecId }
    | { type: 'previewReady'; dataset: SpecId; version: string; rows: RowPage }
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
        case 'partStored': {
            const action = loadingAction(state, event.index);

            return action?.kind === 'edit'
                ? withAction(state, event.index, { ...action, stored: event.stored })
                : state;
        }
        case 'partAnswered': {
            const action = loadingAction(state, event.index);

            return action
                ? withAction(state, event.index, {
                      phase: 'answered',
                      kind: action.kind,
                      part: event.part,
                  })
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
                    [event.dataset]: { phase: 'ready', version: event.version, rows: event.rows },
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
 * replaced by the part an answered action returned for its index. The
 * replacing part is route 4's own one-part answer, kept as sent.
 */
export const shownParts = (state: RunState): ShownPart[] => {
    const parts = state.answer?.parts ?? state.stream.parts;

    return parts.map((part) => {
        const action = state.actions[part.index];

        return { index: part.index, part: action?.phase === 'answered' ? action.part : part };
    });
};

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

/** Route 4's body for a typed question; `route` asks for the Studio route. */
export const questionRequest = (
    question: string,
    { studioRouting }: { studioRouting: boolean },
): AnswerQuestionRequest => (studioRouting ? { question, route: true } : { question });

/** Route 4's body for a dataset's described part. */
export const datasetRequest = (dataset: SpecId): AnswerBaseRequest => ({ base: dataset });
