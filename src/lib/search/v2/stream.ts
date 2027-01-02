/**
 * Route 4's answer as an event stream: `POST /v2/search/resolve` with
 * `Accept: text/event-stream`, through the site's `/v2` gateway
 * (src/lib/proxy/v2).
 *
 * The stream has five events (the contract's `x-sse-events`): `accepted`,
 * `interpretation` with every part's question, one `part` per part as it is
 * read, then `result`, the answer, equal to the buffered body of the same
 * request. A refused question or part stays inside the answer, so a declined
 * answer ends with `result` too. `error`, the problem, ends a stream only
 * for a failure the buffered request would have answered with a non-2xx
 * status. A `:` comment arrives every 15 s to keep the connection open and
 * is skipped.
 *
 * resolveStreamV2 reads the stream into an AnswerStreamState through
 * applyAnswerEvent: the last `part` per index, ordered by index, and the
 * count of parts read as its progress. The stream settles on `result`, as
 * the answer, or on `error`, as the problem. A non-2xx response settles on
 * its problem body, and a 2xx JSON body as the answer, since the two are
 * equal. Anything else, a stream that ends before `result` or `error`
 * included, rejects with an AnswerStreamError.
 */

import { apisCall } from '../../apis/call.ts';
import {
    DEFAULT_STALL_TIMEOUT_MS,
    FrameTooLongError,
    makeSseParser,
    readOrStall,
    SEARCH_BASE,
} from '../searchClient.ts';

import { isProblem } from './problem.ts';
import type {
    Answer,
    AnswerEvent,
    AnswerEventName,
    AnswerRequest,
    Part,
    Problem,
    SseAccepted,
    SseInterpretation,
} from './types.ts';

export const ANSWER_PATH = '/v2/search/resolve';
export const RESTORE_PATH = '/api/search-restore';
export type AnswerStreamRequest = AnswerRequest | { permalink: string };

/** What a stream has said so far. */
export type AnswerStreamState = {
    accepted: SseAccepted | null;
    interpretation: SseInterpretation | null;
    /** The last `part` read for each index, ordered by index. */
    parts: Part[];
    /** How many parts have been read: one per index. */
    progress: number;
};

export const EMPTY_STREAM_STATE: AnswerStreamState = {
    accepted: null,
    interpretation: null,
    parts: [],
    progress: 0,
};

/** How a stream settled: on the answer, or on the problem that ended it. */
export type AnswerStreamOutcome =
    | { kind: 'answer'; answer: Answer; state: AnswerStreamState }
    | {
          kind: 'problem';
          problem: Problem;
          /** The HTTP status: the response's for a non-2xx response, the
           *  problem's own for an `error` event, null when it names none. */
          status: number | null;
          state: AnswerStreamState;
      };

/**
 * Why a stream gave neither an answer nor a problem:
 * - `cut`: the stream ended before `result` or `error`;
 * - `stalled`: nothing arrived for the stall timeout, keep-alives included;
 * - `unreadable`: an event's data, or a non-2xx body, is not what the
 *   contract says it is;
 * - `not_a_stream`: a 2xx response that is neither an event stream nor JSON,
 *   or has no body.
 */
export type AnswerStreamFailure = 'cut' | 'stalled' | 'unreadable' | 'not_a_stream';

export class AnswerStreamError extends Error {
    readonly code: AnswerStreamFailure;
    /** What the stream had said before it failed. */
    readonly state: AnswerStreamState;

    constructor(
        code: AnswerStreamFailure,
        message: string,
        state: AnswerStreamState,
        options?: ErrorOptions,
    ) {
        super(message, options);
        this.name = 'AnswerStreamError';
        this.code = code;
        this.state = state;
    }
}

/** The events route 4's stream sends. */
export const ANSWER_EVENT_NAMES: readonly AnswerEventName[] = [
    'accepted',
    'interpretation',
    'part',
    'result',
    'error',
];

const EVENT_NAMES: ReadonlySet<string> = new Set(ANSWER_EVENT_NAMES);

const isObject = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value);

// The checks a reader needs to act on an event: a part's index, an answer's
// parts, an interpretation's parts, a problem's code and action. The
// contract's schemas cover the rest.
const hasShape = (event: AnswerEventName, data: unknown): boolean => {
    if (!isObject(data)) {
        return false;
    }

    switch (event) {
        case 'accepted':
            return true;
        case 'interpretation':
            return Array.isArray(data.parts);
        case 'part':
            return Number.isInteger(data.index) && typeof data.status === 'string';
        case 'result':
            return Array.isArray(data.parts) && typeof data.status === 'string';
        case 'error':
            return isProblem(data);
    }
};

/**
 * One SSE frame as an AnswerEvent: null for an event name the contract does
 * not list, which a reader skips, and an `unreadable` AnswerStreamError for
 * data that is not JSON or lacks what the event needs.
 */
export const parseAnswerFrame = (
    event: string,
    data: string,
    state: AnswerStreamState = EMPTY_STREAM_STATE,
): AnswerEvent | null => {
    if (!EVENT_NAMES.has(event)) {
        return null;
    }

    const name = event as AnswerEventName;
    let parsed: unknown;

    try {
        parsed = JSON.parse(data);
    } catch (error) {
        throw new AnswerStreamError(
            'unreadable',
            `The answer stream sent a ${name} event whose data is not JSON: ${data.slice(0, 200)}`,
            state,
            { cause: error },
        );
    }

    if (!hasShape(name, parsed)) {
        throw new AnswerStreamError(
            'unreadable',
            `The answer stream sent a ${name} event the page cannot read: ${data.slice(0, 200)}`,
            state,
        );
    }

    // hasShape checked what a reader acts on; the contract types the rest.
    return { event: name, data: parsed } as AnswerEvent;
};

/** `state` after `event`. A `part` replaces any earlier part of its index. */
export const applyAnswerEvent = (
    state: AnswerStreamState,
    event: AnswerEvent,
): AnswerStreamState => {
    switch (event.event) {
        case 'accepted':
            return { ...state, accepted: event.data };
        case 'interpretation':
            return { ...state, interpretation: event.data };
        case 'part': {
            const parts = [
                ...state.parts.filter((part) => part.index !== event.data.index),
                event.data,
            ].toSorted((a, b) => a.index - b.index);

            return { ...state, parts, progress: parts.length };
        }
        case 'result':
        case 'error':
            return state;
    }
};

export type ReadAnswerStreamOptions = {
    /** Called after each event, with the state it left. */
    onEvent?: (event: AnswerEvent, state: AnswerStreamState) => void;
    /** The longest wait for any bytes, keep-alives included. */
    stallTimeoutMs?: number;
};

/** The most characters one event may hold before its closing blank line:
 *  2 MiB, about fifty times the largest recorded answer (41 KB), so a
 *  stream that never ends a frame cannot grow the page's memory for the
 *  whole of the gateway's stream cap. */
export const MAX_FRAME_CHARS = 2 * 1024 * 1024;

/** Read an answer stream's body until `result` or `error`; see the module
 *  comment. A frame past MAX_FRAME_CHARS fails as `unreadable`. */
export const readAnswerStream = async (
    body: ReadableStream<Uint8Array>,
    { onEvent, stallTimeoutMs = DEFAULT_STALL_TIMEOUT_MS }: ReadAnswerStreamOptions = {},
): Promise<AnswerStreamOutcome> => {
    let state = EMPTY_STREAM_STATE;
    // Set from the parser's callback: the outcome, or why there is none.
    const settled: { outcome?: AnswerStreamOutcome; failure?: AnswerStreamError } = {};

    const parse = makeSseParser((name, data) => {
        if (settled.outcome || settled.failure) {
            return;
        }

        let event: AnswerEvent | null;

        try {
            event = parseAnswerFrame(name, data, state);
        } catch (error) {
            settled.failure =
                error instanceof AnswerStreamError
                    ? error
                    : new AnswerStreamError('unreadable', String(error), state);

            return;
        }

        if (!event) {
            return;
        }

        state = applyAnswerEvent(state, event);
        onEvent?.(event, state);

        if (event.event === 'result') {
            settled.outcome = { kind: 'answer', answer: event.data, state };
        } else if (event.event === 'error') {
            settled.outcome = {
                kind: 'problem',
                problem: event.data,
                status: event.data.status ?? null,
                state,
            };
        }
    }, MAX_FRAME_CHARS);
    const feed = (text: string) => {
        try {
            parse(text);
        } catch (error) {
            if (!(error instanceof FrameTooLongError)) throw error;

            settled.failure ??= new AnswerStreamError('unreadable', error.message, state, {
                cause: error,
            });
        }
    };

    const reader = body.getReader();
    const decoder = new TextDecoder();
    // Whether the stream ran to its end; on any other way out the reader
    // cancels the body, so the connection does not outlive the read.
    let ended = false;

    try {
        for (;;) {
            const read = await readOrStall(reader, stallTimeoutMs);

            if (read === 'stalled') {
                throw new AnswerStreamError(
                    'stalled',
                    `The answer stream sent nothing for ${stallTimeoutMs} ms.`,
                    state,
                );
            }

            if (read.done) {
                ended = true;
                // A frame without its closing blank line is incomplete, and is
                // dropped as the SSE format says.
                feed(decoder.decode());
                break;
            }

            feed(decoder.decode(read.value, { stream: true }));

            if (settled.outcome || settled.failure) {
                break;
            }
        }
    } finally {
        if (!ended) {
            await reader.cancel().catch(() => {});
        }

        reader.releaseLock();
    }

    if (settled.failure) {
        throw settled.failure;
    }

    if (settled.outcome) {
        return settled.outcome;
    }

    const read = state.parts.length === 1 ? 'one part' : `${state.parts.length} parts`;

    throw new AnswerStreamError(
        'cut',
        `The answer stream ended after ${read} without a result or an error.`,
        state,
    );
};

const isEventStream = (headers: Headers): boolean =>
    /^text\/event-stream\s*(?:;|$)/i.test(headers.get('content-type') ?? '');

const isJson = (headers: Headers): boolean =>
    /^application\/(?:[\w.+-]+\+)?json\s*(?:;|$)/i.test(headers.get('content-type') ?? '');

/**
 * The response's JSON body, or null for a body that is not JSON. A read cut
 * by `signal` rejects with the signal's reason.
 */
const readJson = async (response: Response, signal: AbortSignal | undefined): Promise<unknown> => {
    try {
        return await response.json();
    } catch {
        signal?.throwIfAborted();
        return null;
    }
};

export type ResolveStreamV2Options = ReadAnswerStreamOptions & {
    /** Cancels the request and the read; the promise rejects with its reason. */
    signal?: AbortSignal;
};

/**
 * Ask route 4 for `request`'s answer as a stream and read it to its end
 * (readAnswerStream). Resolves with the answer or the problem, and rejects
 * with an AnswerStreamError for a stream that gave neither.
 */
export const resolveStreamV2 = async (
    request: AnswerStreamRequest,
    { signal, ...options }: ResolveStreamV2Options = {},
): Promise<AnswerStreamOutcome> => {
    const url = 'permalink' in request ? RESTORE_PATH : `${SEARCH_BASE}${ANSWER_PATH}`;
    const response = await apisCall(fetch, url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
        body: JSON.stringify(request),
        signal,
    });

    if (!response.ok) {
        const body = await readJson(response, signal);

        if (!isProblem(body)) {
            throw new AnswerStreamError(
                'unreadable',
                `The answer request failed with ${response.status} and no problem document.`,
                EMPTY_STREAM_STATE,
            );
        }

        return {
            kind: 'problem',
            problem: body,
            status: response.status,
            state: EMPTY_STREAM_STATE,
        };
    }

    if (isEventStream(response.headers) && response.body) {
        return readAnswerStream(response.body, options);
    }

    if (isJson(response.headers)) {
        const body = await readJson(response, signal);

        if (!isObject(body) || !hasShape('result', body)) {
            throw new AnswerStreamError(
                'unreadable',
                'The answer request returned JSON that is not an answer.',
                EMPTY_STREAM_STATE,
            );
        }

        return { kind: 'answer', answer: body as Answer, state: EMPTY_STREAM_STATE };
    }

    throw new AnswerStreamError(
        'not_a_stream',
        `The answer request returned ${response.headers.get('content-type') ?? 'no content type'}, not an event stream.`,
        EMPTY_STREAM_STATE,
    );
};
