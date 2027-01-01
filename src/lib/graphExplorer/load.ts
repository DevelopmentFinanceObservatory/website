/**
 * Requests to the Graph API through the site's proxy. A 503 while it builds the schema or its
 * workers are busy, or a 429 from the proxy, is waited out for up to a minute when it has
 * `Retry-After`, unless the problem says `retryable: false`.
 */
import { asRecord } from '../asRecord.ts';
import { readNodeView, WireShapeError, type SchemaNodeView } from './wire.ts';

export const SCHEMA_URL = '/api/graph-explorer/schema';
export const USAGE_URL = `${SCHEMA_URL}/usage`;
export const BASE_USAGE_URL = `${USAGE_URL}/base`;
export const UN_USAGE_URL = `${USAGE_URL}/un_system`;
export const TERMS_URL = `${SCHEMA_URL}/terms`;
export const UN_TERMS_URL = `${TERMS_URL}/un_system`;

export const RETRY_WAIT_MS = 60_000;

/** The wait when `Retry-After` is present but unreadable. */
const FALLBACK_RETRY_MS = 5_000;

const MIN_RETRY_MS = 1_000;

/** How long one request may take, its body included. */
export const REQUEST_TIMEOUT_MS = 30_000;

/** How long loading one document may take, waits included. */
export const LOAD_LIMIT_MS = 2 * 60_000;

export const BUILDING = 'building the schema for this graph';

/** `unavailable` is a 503 of a cause this page does not know, and `busy` the proxy's 429. */
export type WaitCause = 'schema_building' | 'check_busy' | 'unavailable' | 'busy';

const WAITED: ReadonlySet<number> = new Set([503, 429]);

const UNAVAILABLE: Readonly<Record<Exclude<WaitCause, 'busy'>, string>> = {
    schema_building: `still ${BUILDING}`,
    check_busy: 'busy with other checks',
    unavailable: 'not ready to answer',
};

const unavailableCause = (code: string | null): Exclude<WaitCause, 'busy'> =>
    code === 'schema_building' || code === 'check_busy' ? code : 'unavailable';

export const waitText = (retryInMs: number, cause: WaitCause): string => {
    const seconds = Math.ceil(retryInMs / 1000);
    const lead =
        cause === 'busy'
            ? 'This site has had many requests from your address in the last minute.'
            : `The Graph API is ${UNAVAILABLE[cause]}.`;
    return `${lead} Trying again in ${seconds} s.`;
};

/** `build_timeout` and `unavailable` mean the wait on a 503 ran out. */
export type FailureReason =
    'unreachable' | 'timeout' | 'not_json' | 'shape' | 'status' | 'build_timeout' | 'unavailable';

export type FailureDetails<TReason extends string> = {
    readonly reason: TReason;
    readonly status?: number;
    readonly detail?: string | null;
    /** Without the message's opening that names the request. The message stands in when unset. */
    readonly explanation?: string;
    readonly cause?: unknown;
};

export class GraphFailure<TReason extends string> extends Error {
    readonly reason: TReason;
    readonly status: number | null;
    readonly detail: string | null;
    /** What went wrong, for a screen whose heading already names the request. */
    readonly explanation: string;

    constructor(
        message: string,
        { reason, status, detail, explanation, cause }: FailureDetails<TReason>,
    ) {
        super(message, cause === undefined ? undefined : { cause });
        this.reason = reason;
        this.status = status ?? null;
        this.detail = detail ?? null;
        this.explanation = explanation ?? message;
    }
}

export class LoadError extends GraphFailure<FailureReason> {
    override name = 'LoadError';
}

/**
 * `run` aborts with the caller or after `limitMs`, and `request()` also after `requestMs`.
 * `timedOut()` is true when a bound, not the caller, stopped it.
 */
export const bounded = (
    signal: AbortSignal | undefined,
    { limitMs, requestMs }: { limitMs: number; requestMs: number },
) => {
    const limit = AbortSignal.timeout(limitMs);
    const run = signal ? AbortSignal.any([signal, limit]) : limit;
    let current = run;
    return {
        signal,
        run,
        request: (): AbortSignal => {
            current = AbortSignal.any([run, AbortSignal.timeout(requestMs)]);
            return current;
        },
        timedOut: (): boolean => !signal?.aborted && (run.aborted || current.aborted),
    };
};

export type Bounds = ReturnType<typeof bounded>;

const retryAfterMs = (header: string, nowMs: number): number => {
    const trimmed = header.trim();
    if (/^\d+$/.test(trimmed)) return Number(trimmed) * 1000;
    const date = Date.parse(trimmed);
    return Number.isNaN(date) ? FALLBACK_RETRY_MS : date - nowMs;
};

/** Null to stop, as past RETRY_WAIT_MS after the first wait. */
export const retryDelay = ({
    status,
    retryAfter,
    waitedMs,
    nowMs,
}: {
    status: number;
    retryAfter: string | null;
    waitedMs: number;
    nowMs: number;
}): number | null => {
    if (!WAITED.has(status) || retryAfter === null) return null;
    const remaining = RETRY_WAIT_MS - waitedMs;
    if (remaining <= 0) return null;
    return Math.min(Math.max(retryAfterMs(retryAfter, nowMs), MIN_RETRY_MS), remaining);
};

/** Resolves after `ms`, or rejects with the signal's reason when it aborts first. */
export const abortable = (ms: number, signal?: AbortSignal): Promise<void> =>
    new Promise((resolve, reject) => {
        if (signal?.aborted) return reject(signal.reason);
        const timer = setTimeout(resolve, ms);
        signal?.addEventListener(
            'abort',
            () => {
                clearTimeout(timer);
                reject(signal.reason);
            },
            { once: true },
        );
    });

export type Problem = {
    readonly text: string | null;
    readonly pointer: string | null;
    /** `cause.code` of the problem. */
    readonly cause: string | null;
    /** False when asking again cannot help. */
    readonly retryable: boolean | null;
};

const NO_PROBLEM: Problem = { text: null, pointer: null, cause: null, retryable: null };

const nonEmpty = (value: unknown): string | null =>
    typeof value === 'string' && value !== '' ? value : null;

export const readProblem = async (response: Response): Promise<Problem> => {
    try {
        const body = asRecord(await response.json());
        return {
            text: nonEmpty(body?.detail) ?? nonEmpty(body?.title),
            pointer: nonEmpty(body?.pointer),
            cause: nonEmpty(body?.cause) ?? nonEmpty(asRecord(body?.cause)?.code),
            retryable:
                typeof body?.retryable === 'boolean'
                    ? body.retryable
                    : body?.action === 'stop'
                      ? false
                      : null,
        };
    } catch {
        return NO_PROBLEM;
    }
};

export type RequestWords = {
    /** Heads a failure after the request went out: "The check stopped". */
    readonly stopped: string;
    /** Heads a request that could not go out: "The check could not be sent". */
    readonly unsent: string;
    /** Heads an answer the page cannot read: "The check answered". */
    readonly answered: string;
};

export type GraphRequest<TAnswer> = {
    readonly url: string;
    readonly init?: Omit<RequestInit, 'signal'>;
    readonly read: (body: unknown) => TAnswer;
    /** The answer a failing status gives, or null to fail with it. */
    readonly refusal?: (status: number, problem: Problem) => TAnswer | null;
};

export type RequestOptions = {
    readonly bounds: Bounds;
    readonly words: RequestWords;
    readonly fail: (message: string, details: FailureDetails<FailureReason>) => Error;
    readonly onWait?: (retryInMs: number, cause: WaitCause) => void;
    readonly fetch?: typeof fetch;
    readonly sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
    readonly now?: () => number;
};

/**
 * Sends `request` until it is answered, waiting on a 503 or 429 with `Retry-After` unless the
 * problem says `retryable: false`. A request past the bounds fails with reason `timeout`, and an
 * abort rejects with the caller's signal's reason, untouched.
 */
export async function requestGraph<TAnswer>(
    request: GraphRequest<TAnswer>,
    options: RequestOptions,
): Promise<TAnswer> {
    const { bounds, words, fail, onWait, fetch: send = fetch, sleep = abortable } = options;
    const now = options.now ?? Date.now;
    /** Fails with "<head>: <what>." as the message and "<What>." as the explanation. */
    const failAs = (
        head: string,
        what: string,
        details: Omit<FailureDetails<FailureReason>, 'explanation'>,
    ) =>
        fail(`${head}: ${what}.`, {
            ...details,
            explanation: `${what.charAt(0).toUpperCase()}${what.slice(1)}.`,
        });
    const timeout = (cause?: unknown) =>
        failAs(words.stopped, 'the Graph API did not answer in time', {
            reason: 'timeout',
            cause,
        });
    /** The caller's abort untouched, a bound as `timeout`, else `fallback`. */
    const failed = (error: unknown, fallback: () => unknown): unknown => {
        if (bounds.signal?.aborted) return error;
        return bounds.timedOut() ? timeout(error) : fallback();
    };

    let firstWait: number | null = null;
    for (;;) {
        let response: Response;
        try {
            response = await send(request.url, { ...request.init, signal: bounds.request() });
        } catch (error) {
            throw failed(error, () =>
                failAs(words.unsent, 'the Graph API did not answer', {
                    reason: 'unreachable',
                    cause: error,
                }),
            );
        }

        if (response.ok) {
            let body: unknown;
            try {
                body = await response.json();
            } catch (error) {
                throw failed(error, () =>
                    fail(`${words.answered} with a body that is not JSON.`, {
                        reason: 'not_json',
                        explanation: 'The Graph API answered with a body that is not JSON.',
                        cause: error,
                    }),
                );
            }
            try {
                return request.read(body);
            } catch (error) {
                if (!(error instanceof WireShapeError)) throw error;
                throw fail(
                    `${words.answered} with a shape this page does not read: ${error.message}.`,
                    {
                        reason: 'shape',
                        detail: error.message,
                        explanation: `The Graph API answered with a shape this page does not read: ${error.message}.`,
                        cause: error,
                    },
                );
            }
        }

        const { status } = response;
        const read = await readProblem(response);
        const problem = read.text;
        if (problem === null && bounds.timedOut()) throw timeout();

        const retryAfter = response.headers.get('retry-after');
        const waited = retryAfter !== null && WAITED.has(status) && read.retryable !== false;
        const at = now();
        if (waited) firstWait ??= at;
        const delay = waited
            ? retryDelay({ status, retryAfter, waitedMs: at - (firstWait ?? at), nowMs: at })
            : null;
        const cause = status === 429 ? 'busy' : unavailableCause(read.cause);
        if (delay !== null) {
            onWait?.(delay, cause);
            try {
                await sleep(delay, bounds.run);
            } catch (error) {
                throw failed(error, () => error);
            }
            continue;
        }

        const answer = request.refusal?.(status, read) ?? null;
        if (answer !== null) return answer;
        if (waited && cause !== 'busy') {
            throw failAs(
                words.stopped,
                `the Graph API was ${cause === 'check_busy' ? 'still ' : ''}${UNAVAILABLE[cause]} after a minute`,
                {
                    reason: cause === 'schema_building' ? 'build_timeout' : 'unavailable',
                    status,
                    detail: problem,
                },
            );
        }
        if (waited) {
            throw failAs(
                words.stopped,
                'this site was still refusing requests from your address after a minute',
                { reason: 'status', status, detail: problem },
            );
        }
        throw failAs(
            words.stopped,
            `the Graph API answered ${status}${problem ? ` (${problem})` : ''}`,
            { reason: 'status', status, detail: problem },
        );
    }
}

export type LoadOptions = {
    readonly signal?: AbortSignal;
    readonly requestTimeoutMs?: number;
    readonly limitMs?: number;
    readonly onWait?: (retryInMs: number, cause: WaitCause) => void;
    readonly fetch?: typeof fetch;
    readonly sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
    readonly now?: () => number;
};

/** `what` names the document in errors ("The model"). */
export async function loadDocument<TDocument>(
    what: string,
    url: string,
    read: (body: unknown) => TDocument,
    options: LoadOptions = {},
): Promise<TDocument> {
    return load(what, { url, read }, options);
}

/** A document this Graph API does not serve: a 404 with `cause.code` `origin_not_served`. */
export type NotServed = { readonly status: 'notServed' };

const ORIGIN_NOT_SERVED_CODE = 'origin_not_served';

export const NOT_SERVED: NotServed = Object.freeze({ status: 'notServed' });

export const isNotServed = (value: unknown): value is NotServed => value === NOT_SERVED;

/** A node the graph does not have: the node view's 404 with `node_not_held`. */
export type NotHeld = { readonly status: 'notHeld' };

export const NOT_HELD: NotHeld = Object.freeze({ status: 'notHeld' });

/** The node view's 404 with `origin_not_served`: the UN System Data Commons is off there. */
export type OriginNotServed = { readonly status: 'originNotServed' };

export const ORIGIN_NOT_SERVED: OriginNotServed = Object.freeze({ status: 'originNotServed' });

/** The node view's 500 with `node_view_too_large`: a country's geoJson runs to megabytes. */
export type TooLarge = { readonly status: 'tooLarge' };

export const TOO_LARGE: TooLarge = Object.freeze({ status: 'tooLarge' });

/** The node view's 500 with `graph_not_advancing`, which the Graph API marks not retryable. */
export type NotAdvancing = { readonly status: 'notAdvancing' };

export const NOT_ADVANCING: NotAdvancing = Object.freeze({ status: 'notAdvancing' });

/** An answer that ends a load for good: asking again gets the same answer. */
export type Refusal = NotServed | NotHeld | OriginNotServed | TooLarge | NotAdvancing;

export const isRefusal = (value: unknown): value is Refusal =>
    value === NOT_SERVED ||
    value === NOT_HELD ||
    value === ORIGIN_NOT_SERVED ||
    value === TOO_LARGE ||
    value === NOT_ADVANCING;

/**
 * A 404 whose `cause.code` is `origin_not_served` gives NOT_SERVED, which is final. Any other 404,
 * such as from an API revision without the route, fails, so a retry can clear it.
 */
export async function loadServed<TDocument>(
    what: string,
    url: string,
    read: (body: unknown) => TDocument,
    options: LoadOptions = {},
): Promise<TDocument | NotServed> {
    return load<TDocument | NotServed>(
        what,
        {
            url,
            read,
            refusal: (status, problem) =>
                status === 404 && problem.cause === ORIGIN_NOT_SERVED_CODE ? NOT_SERVED : null,
        },
        options,
    );
}

/**
 * Null for a dcid with a `.` or `..` segment: a URL resolves one even encoded as `%2E`, so no path
 * names such a dcid. The route reads `/` as part of the dcid, so slashes stay unencoded.
 */
export const nodeViewUrl = (dcid: string): string | null => {
    const segments = dcid.split('/');
    if (segments.some((segment) => segment === '.' || segment === '..')) return null;
    return `${SCHEMA_URL}/node/${segments.map(encodeURIComponent).join('/')}`;
};

export const nodeViewName = (dcid: string): string => `The graph's view of ${dcid}`;

/**
 * A 404 with neither `node_not_held` nor `origin_not_served` gives NOT_SERVED, because the API
 * lacks the route. No refusal is waited on or retried. A dcid no path can name gives NOT_HELD with
 * no request.
 */
export async function loadNodeView(
    dcid: string,
    options: LoadOptions = {},
): Promise<SchemaNodeView | Refusal> {
    const url = nodeViewUrl(dcid);
    if (url === null) return NOT_HELD;
    return load<SchemaNodeView | Refusal>(
        nodeViewName(dcid),
        {
            url,
            read: readNodeView,
            refusal: (status, problem) => {
                if (status === 500 && problem.cause === 'node_view_too_large') return TOO_LARGE;
                if (status === 500 && problem.cause === 'graph_not_advancing') {
                    return NOT_ADVANCING;
                }
                if (status !== 404) return null;
                if (problem.cause === 'node_not_held') return NOT_HELD;
                return problem.cause === ORIGIN_NOT_SERVED_CODE ? ORIGIN_NOT_SERVED : NOT_SERVED;
            },
        },
        options,
    );
}

async function load<TAnswer>(
    what: string,
    request: Omit<GraphRequest<TAnswer>, 'init'>,
    options: LoadOptions,
): Promise<TAnswer> {
    const bounds = bounded(options.signal, {
        limitMs: options.limitMs ?? LOAD_LIMIT_MS,
        requestMs: options.requestTimeoutMs ?? REQUEST_TIMEOUT_MS,
    });
    return requestGraph(
        { ...request, init: { headers: { accept: 'application/json' } } },
        {
            ...options,
            bounds,
            words: {
                stopped: `${what} could not be loaded`,
                unsent: `${what} could not be requested`,
                answered: `${what} arrived`,
            },
            fail: (message, details) => new LoadError(message, details),
        },
    );
}

export type Waiting = { readonly retryInMs: number; readonly cause: WaitCause };

export type Loadable<TValue> =
    | { readonly status: 'loading'; readonly waiting: Waiting | null }
    | { readonly status: 'ready'; readonly value: TValue }
    | {
          readonly status: 'failed';
          readonly reason: FailureReason | 'unexpected';
          /** The failure in full, naming the document: "The model could not be loaded: ...". */
          readonly message: string;
          /** What went wrong, for a screen whose heading names the document already. */
          readonly explanation: string;
      };

export const LOADING = { status: 'loading', waiting: null } as const;

export type Servable<TValue> = Loadable<TValue> | NotServed;

export type NodeViewState = Loadable<SchemaNodeView> | Refusal;

export const settled = (state: Servable<unknown> | null): boolean =>
    state !== null && state.status !== 'loading';

export const loadFailure = (error: unknown, what: string): Loadable<never> => {
    if (error instanceof LoadError) {
        return {
            status: 'failed',
            reason: error.reason,
            message: error.message,
            explanation: error.explanation,
        };
    }
    console.error(`Graph Explorer: loading ${what} failed`, error);
    return {
        status: 'failed',
        reason: 'unexpected',
        message: `${what} could not be loaded: something went wrong reading it.`,
        explanation: 'Something went wrong reading it.',
    };
};

export type SharedLoad = {
    /** Begins the load unless it is running or done; `retry` also begins it again after a failure. */
    readonly start: (retry?: boolean) => void;
    /** Stops a running load and forgets it, so the next `start` begins it again. */
    readonly abort: () => void;
};

/**
 * A load that runs once for every caller of `start`. `abort` forgets a running load and publishes
 * null, so a caller that aborts and starts again, as React's StrictMode does with an effect, gets a
 * fresh load. `retry` leaves a refusal alone.
 */
export function sharedLoad<TValue, TRefusal extends Refusal = NotServed>({
    what,
    load,
    publish,
}: {
    what: string;
    load: (options: {
        signal: AbortSignal;
        onWait: (retryInMs: number, cause: WaitCause) => void;
    }) => Promise<TValue | TRefusal>;
    publish: (state: Loadable<TValue> | TRefusal | null) => void;
}): SharedLoad {
    let state: Loadable<TValue> | TRefusal | null = null;
    let running: AbortController | null = null;
    const set = (next: Loadable<TValue> | TRefusal | null) => {
        state = next;
        publish(next);
    };
    const isRefused = (value: TValue | TRefusal): value is TRefusal => isRefusal(value);

    return {
        start: (retry = false) => {
            if (state !== null && !(retry && state.status === 'failed')) return;
            const controller = new AbortController();
            running = controller;
            const update = (next: Loadable<TValue> | TRefusal) => {
                if (controller.signal.aborted) return;
                if (next.status !== 'loading') running = null;
                set(next);
            };
            update(LOADING);
            load({
                signal: controller.signal,
                onWait: (retryInMs, cause) =>
                    update({ status: 'loading', waiting: { retryInMs, cause } }),
            }).then(
                (value) => update(isRefused(value) ? value : { status: 'ready', value }),
                (error: unknown) => update(loadFailure(error, what)),
            );
        },
        abort: () => {
            if (running === null) return;
            running.abort();
            running = null;
            set(null);
        },
    };
}

export type KeyedLoads = {
    /**
     * Starts the load unless it is running or done, and gives the function that lets go. Letting go
     * of the last hold on a running load aborts it, so the next hold starts it again.
     */
    readonly hold: (key: string) => () => void;
    readonly retry: (key: string) => void;
};

/** Kept for the registry's life, so a key that loaded or was refused is never asked for again. */
export function keyedLoads<TValue, TRefusal extends Refusal = NotServed>({
    what,
    load,
    publish,
}: {
    what: (key: string) => string;
    load: (
        key: string,
        options: { signal: AbortSignal; onWait: (retryInMs: number, cause: WaitCause) => void },
    ) => Promise<TValue | TRefusal>;
    publish: (key: string, state: Loadable<TValue> | TRefusal | null) => void;
}): KeyedLoads {
    const entries = new Map<string, { shared: SharedLoad; holds: number }>();
    const entry = (key: string) => {
        let found = entries.get(key);
        if (found === undefined) {
            found = {
                shared: sharedLoad<TValue, TRefusal>({
                    what: what(key),
                    load: (options) => load(key, options),
                    publish: (state) => publish(key, state),
                }),
                holds: 0,
            };
            entries.set(key, found);
        }
        return found;
    };

    return {
        hold: (key) => {
            const held = entry(key);
            held.holds += 1;
            held.shared.start();
            let released = false;
            return () => {
                if (released) return;
                released = true;
                held.holds -= 1;
                if (held.holds === 0) held.shared.abort();
            };
        },
        retry: (key) => entries.get(key)?.shared.start(true),
    };
}
