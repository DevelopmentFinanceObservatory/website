/**
 * Studio v1 transport: POST + SSE against the harness's `/api/studio/*` routes, through the site's
 * proxy, which adds the bearer. A stream ends on `done`, on a pausing frame (`plan.proposed` or
 * `elicitation.request`, answered via `runInterrupt`) or on an `error` frame. Transport failures
 * surface as a synthetic `error` frame, so the UI has one failure path. A `:` comment is a
 * keep-alive, the page's sign that a quiet stream is still open.
 */

import { COMPONENT_ID } from '../components/paths.ts';
import type {
    ApplyChange,
    ApplyChoice,
    ApplyUnit,
    CancelRequest,
    ClientFeature,
    CompositionManifest,
    CompositionMutation,
    ConversationRead,
    InterruptResponse,
    MutationOperation,
    CardChanges,
    PlaceOption,
    PlacesLabel,
    PlacesOffer,
    PlacesOptions,
    PlanRevisionStaleError,
    PromptSource,
    ResumeRequest,
    Seed,
    StudioFrame,
    ToolError,
    TurnRequest,
    WindowOffer,
} from './wire';

import { asRecord } from '../asRecord.ts';
import { refusalRetryable } from '../search/refusalRetryable.ts';
import { warningsOf } from '../search/v2/warnings.ts';
import { SIGN_IN_REQUIRED } from './studioAccess.ts';
import { isTextTooLong, TEXT_TOO_LONG_MESSAGE } from './interruptText.ts';
import { type LiveCard, periodFieldsOf } from './liveBackend.ts';
import { describedPayload } from './payload.ts';

/** The harness ends a cancelled stream within about 5 s. */
export const STOP_GRACE_MS = 10_000;

/**
 * How long the page waits on a stop of a plan-card switch. The harness can take 5 s to read the
 * Stop on another instance, then re-offers the plan on the same stream. A shorter grace would close
 * the stream on a live pause.
 */
export const SWITCH_STOP_GRACE_MS = 15_000;

const transportError = (detail: string): StudioFrame => ({
    event: 'error',
    seq: -1,
    error: {
        error: 'transient_unavailable',
        retry: 'retry_after_delay',
        detail,
    } as ToolError,
});

/** A problem document the site proxy answered with itself. `upstreamStatus` is the status of a
 *  harness that answered before the relay failed, null when it was not reached. */
export type ProxyProblem = {
    code: string;
    upstreamStatus: number | null;
    retryAfterSeconds: number | null;
};

export type StreamRefusal = {
    status: number;
    detail: string | null;
    error: PlanRevisionStaleError | null;
    proxy?: ProxyProblem;
};

export const TURN_INDEX_HEADER = 'x-dfo-turn-index';

export const turnIndexOf = (headers: Headers): number | null => {
    const value = headers.get(TURN_INDEX_HEADER);
    const index = value !== null && /^\d+$/.test(value) ? Number(value) : 0;

    return index > 0 ? index : null;
};

/** `onRefusal` and `onUnreachable` return true when they have dealt with it, and no `error` frame
 *  follows. `onBusyWait` hears the seconds a request waits because another stream has the
 *  conversation, and null when it goes again. */
export type StreamHandlers = {
    onFrame: (frame: StudioFrame) => void;
    onTurnIndex?: (index: number) => void;
    onKeepAlive?: () => void;
    onBusyWait?: (seconds: number | null) => void;
    onRefusal?: (refusal: StreamRefusal) => boolean;
    onUnreachable?: (detail: string) => boolean;
    onSessionGone?: () => void;
};

const asToolError = (body: unknown): PlanRevisionStaleError | null =>
    body !== null &&
    typeof body === 'object' &&
    typeof (body as ToolError).error === 'string' &&
    typeof (body as ToolError).detail === 'string'
        ? (body as ToolError)
        : null;

const asProxyProblem = (body: unknown, headers: Headers): ProxyProblem | null => {
    if (body === null || typeof body !== 'object' || 'error' in body) {
        return null;
    }

    const { code, upstream_status: upstreamStatus } = body as Record<string, unknown>;
    const retryAfter = Number.parseInt(headers.get('retry-after') ?? '', 10);

    return typeof code === 'string'
        ? {
              code,
              upstreamStatus: typeof upstreamStatus === 'number' ? upstreamStatus : null,
              retryAfterSeconds: Number.isFinite(retryAfter) ? retryAfter : null,
          }
        : null;
};

const streamStudio = async (
    endpoint: 'turn' | 'interrupt' | 'resume',
    body: TurnRequest | InterruptResponse | ResumeRequest,
    { onFrame, onTurnIndex, onKeepAlive, onRefusal, onUnreachable }: StreamHandlers,
    signal?: AbortSignal,
): Promise<void> => {
    let res: Response;

    try {
        res = await fetch(`/api/studio/${endpoint}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
            body: JSON.stringify(body),
            signal,
        });
    } catch (error) {
        if ((error as Error).name === 'AbortError') {
            throw error;
        }

        if (!onUnreachable?.((error as Error).message)) {
            onFrame(transportError((error as Error).message));
        }

        return;
    }

    if (!res.ok || !res.body) {
        let detail: string | null = null;
        let error: PlanRevisionStaleError | null = null;
        let proxy: ProxyProblem | null = null;
        let tooLong = false;

        try {
            const parsed = (await res.json()) as { detail?: unknown };

            tooLong = endpoint === 'interrupt' && isTextTooLong(res.status, parsed);

            error = asToolError(parsed);
            proxy = asProxyProblem(parsed, res.headers);

            if (typeof parsed.detail === 'string') {
                detail = parsed.detail;
            }
        } catch {}

        if (
            !res.ok &&
            onRefusal?.({ status: res.status, detail, error, ...(proxy && { proxy }) })
        ) {
            return;
        }

        onFrame(transportError(tooLong ? TEXT_TOO_LONG_MESSAGE : (detail ?? `HTTP ${res.status}`)));

        return;
    }

    const turnIndex = turnIndexOf(res.headers);

    if (turnIndex !== null) {
        onTurnIndex?.(turnIndex);
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    const flush = (chunk: string) => {
        for (const line of chunk.split('\n')) {
            if (line.startsWith(':')) {
                onKeepAlive?.();
                continue;
            }

            if (!line.startsWith('data:')) {
                continue;
            }

            const payload = line.slice(5).trim();

            if (!payload) {
                continue;
            }

            try {
                onFrame(JSON.parse(payload) as StudioFrame);
            } catch {}
        }
    };

    for (;;) {
        const { done, value } = await reader.read();

        if (done) {
            break;
        }

        buffer += decoder.decode(value, { stream: true });

        let boundary: number;

        while ((boundary = buffer.indexOf('\n\n')) !== -1) {
            flush(buffer.slice(0, boundary));
            buffer = buffer.slice(boundary + 2);
        }
    }

    if (buffer.trim()) {
        flush(buffer);
    }
};

export const CLIENT_FEATURES: ClientFeature[] = ['unit_question', 'multi_select', 'session_title'];

/** `holdRemovals` asks the harness to hold a removal's `composition.updated` until after the turn's
 *  next drawing line. */
export type StreamAsk = { holdRemovals?: boolean };

const askOf = ({ holdRemovals }: StreamAsk = {}) => (holdRemovals ? { hold_removals: true } : {});

export type TurnExtras = Partial<
    Pick<
        TurnRequest,
        | 'authored'
        | 'component_ref'
        | 'auto_add'
        | 'surface'
        | 'seed_spec'
        | 'after_turn'
        | 'prompt_source'
    >
>;

export const handoffExtras = (
    seeds: Seed[] | null | undefined,
    source: PromptSource | undefined,
): TurnExtras => ({
    ...(seeds && { seed_spec: seeds }),
    ...(source && { prompt_source: source }),
});

export const runTurn = (
    conversationId: string,
    message: string,
    handlers: StreamHandlers,
    signal?: AbortSignal,
    extras?: TurnExtras,
    ask?: StreamAsk,
): Promise<void> =>
    streamStudio(
        'turn',
        {
            kind: 'turn.request',
            schema_version: 1,
            conversation_id: conversationId,
            message,
            ...extras,
            client_features: CLIENT_FEATURES,
            ...askOf(ask),
        },
        handlers,
        signal,
    );

export const runApplyChoice = (
    conversationId: string,
    { choice_id, option_id, turn, spec_id }: ApplyChoice,
    handlers: StreamHandlers,
    signal?: AbortSignal,
    ask?: StreamAsk,
): Promise<void> =>
    streamStudio(
        'turn',
        {
            kind: 'turn.request',
            schema_version: 1,
            conversation_id: conversationId,
            apply_choice: { choice_id, option_id, turn, spec_id },
            client_features: CLIENT_FEATURES,
            ...askOf(ask),
        },
        handlers,
        signal,
    );

export const runApplyUnit = (
    conversationId: string,
    { component_id, spec_id, turn, unit }: ApplyUnit,
    handlers: StreamHandlers,
    signal?: AbortSignal,
    ask?: StreamAsk,
): Promise<void> =>
    streamStudio(
        'turn',
        {
            kind: 'turn.request',
            schema_version: 1,
            conversation_id: conversationId,
            apply_unit: { component_id, spec_id, turn, unit },
            client_features: CLIENT_FEATURES,
            ...askOf(ask),
        },
        handlers,
        signal,
    );

export const runApplyChange = (
    conversationId: string,
    { component_id, spec_id, change }: ApplyChange,
    handlers: StreamHandlers,
    signal?: AbortSignal,
    ask?: StreamAsk,
): Promise<void> =>
    streamStudio(
        'turn',
        {
            kind: 'turn.request',
            schema_version: 1,
            conversation_id: conversationId,
            apply_change: { component_id, spec_id, change },
            client_features: CLIENT_FEATURES,
            ...askOf(ask),
        },
        handlers,
        signal,
    );

export const runInterrupt = (
    conversationId: string,
    interruptId: string,
    reply: Pick<
        InterruptResponse,
        'decision' | 'payload' | 'answers' | 'choice_id' | 'option_id' | 'plan_revision' | 'unit'
    >,
    handlers: StreamHandlers,
    signal?: AbortSignal,
    ask?: StreamAsk,
): Promise<void> =>
    streamStudio(
        'interrupt',
        {
            kind: 'interrupt.response',
            schema_version: 1,
            conversation_id: conversationId,
            interrupt_id: interruptId,
            ...reply,
            client_features: CLIENT_FEATURES,
            ...askOf(ask),
        },
        handlers,
        signal,
    );

/** Carries on the open turn `turnIndex`, which is running with no stream reading it. */
export const runResume = (
    conversationId: string,
    turnIndex: number,
    handlers: StreamHandlers,
    signal?: AbortSignal,
    ask?: StreamAsk,
): Promise<void> =>
    streamStudio(
        'resume',
        {
            kind: 'turn.resume',
            schema_version: 1,
            conversation_id: conversationId,
            turn_index: turnIndex,
            ...askOf(ask),
        },
        handlers,
        signal,
    );

/** At least a second, so a lease about to lapse is not asked about in a tight loop. */
export const busyRetryAfter = (refusal: StreamRefusal): number | null =>
    refusal.status === 409 && refusal.error?.error === 'transient_unavailable'
        ? Math.max(1, refusal.error.retry_after_seconds ?? 1)
        : null;

export const CONVERTING_WAIT_CAP_SECONDS = 30;

/** For a conversation that is being converted. Callers retry once. */
export const convertingRetryAfter = (refusal: StreamRefusal): number | null =>
    refusal.status === 503 &&
    refusal.error?.error === 'transient_unavailable' &&
    refusal.error.constraint_id === 'conversation_converting'
        ? Math.min(CONVERTING_WAIT_CAP_SECONDS, Math.max(1, refusal.error.retry_after_seconds ?? 1))
        : null;

export const isConversationUnconvertible = (refusal: StreamRefusal): boolean =>
    refusal.status === 503 &&
    refusal.error?.error === 'capability_unavailable' &&
    refusal.error.constraint_id === 'conversation_unconvertible';

/**
 * `unsent` includes a request that sleeps in `whileBusy`. `admitted`: the harness named the turn or
 * sent a frame.
 */
export type RequestPhase = 'unsent' | 'sent' | 'admitted';

/**
 * `on-admit` cancels once the response names the turn. `after-grace` reads the stream until the
 * harness ends it. `refunded` marks a prompt the site's meter gives back.
 */
export type StopAction = {
    cancel: 'now' | 'on-admit' | 'none';
    abort: 'now' | 'after-grace';
    refunded: boolean;
};

/**
 * A sent request is left open: a harness that admits it after the client has gone keeps the turn
 * open with no stream, so the cancel goes out once the response names the turn. An unsent request
 * ends with no cancel, since the turn running may be another stream's. On a page that watches
 * another tab's turn, Stop cancels that turn.
 */
export const stopAction = ({
    phase,
    metered,
}: {
    phase: RequestPhase;
    metered: boolean;
}): StopAction => {
    switch (phase) {
        case 'admitted':
            return { cancel: 'now', abort: 'after-grace', refunded: false };
        case 'sent':
            return { cancel: 'on-admit', abort: 'after-grace', refunded: false };
        case 'unsent':
            return { cancel: 'none', abort: 'now', refunded: metered };
    }
};

/**
 * `handlers` with a record of where the request stands and what a Stop does to it. A Stop while the
 * request was `sent` is decided again when the harness answers, and `onStopChange` hears the new
 * action. A stream that carries on `admittedTurn` starts `admitted`, so its Stop cancels at once: a
 * later frame may come after another turn has begun, and a cancel deferred to it could name the
 * wrong turn.
 */
export const watchAdmission = (
    handlers: StreamHandlers,
    {
        onStopChange,
        admittedTurn = null,
    }: { onStopChange?: (action: StopAction) => void; admittedTurn?: number | null } = {},
): {
    handlers: StreamHandlers;
    phase: () => RequestPhase;
    turnIndex: () => number | null;
    start: () => void;
    stop: (metered: boolean) => StopAction;
} => {
    let phase: RequestPhase = 'unsent';
    let turnIndex = admittedTurn;
    let waiting: { metered: boolean } | null = null;

    const enter = (next: RequestPhase) => {
        if (phase === 'admitted') {
            return;
        }

        phase = next;

        if (waiting && next !== 'sent') {
            const action = stopAction({ phase: next, metered: waiting.metered });

            waiting = null;
            onStopChange?.(action);
        }
    };

    return {
        handlers: {
            ...handlers,
            onTurnIndex: (index) => {
                turnIndex = index;
                enter('admitted');
                handlers.onTurnIndex?.(index);
            },
            onFrame: (frame) => {
                enter('admitted');
                handlers.onFrame(frame);
            },
            onBusyWait: (seconds) => {
                enter(seconds === null ? 'sent' : 'unsent');
                handlers.onBusyWait?.(seconds);
            },
        },
        phase: () => phase,
        turnIndex: () => turnIndex,
        start: () => enter(admittedTurn === null ? 'sent' : 'admitted'),
        stop: (metered) => {
            const action = stopAction({ phase, metered });

            waiting = action.cancel === 'on-admit' ? { metered } : null;

            return action;
        },
    };
};

export const isTurnMoved = (refusal: StreamRefusal): boolean =>
    refusal.status === 409 && refusal.error?.constraint_id === 'turn_moved';

export const abortableSleep = (ms: number, signal?: AbortSignal): Promise<void> =>
    new Promise((resolve, reject) => {
        const aborted = () => {
            clearTimeout(timer);
            reject(new DOMException('The wait was aborted.', 'AbortError'));
        };
        const timer = setTimeout(() => {
            signal?.removeEventListener('abort', aborted);
            resolve();
        }, ms);

        if (signal?.aborted) {
            aborted();
        } else {
            signal?.addEventListener('abort', aborted, { once: true });
        }
    });

/**
 * Waits and asks again while another stream has the conversation. A `signal` aborted during a wait
 * rejects with an AbortError and sends nothing more.
 */
export const whileBusy = async (
    run: (handlers: StreamHandlers) => Promise<void>,
    handlers: StreamHandlers,
    signal?: AbortSignal,
    {
        sleep = abortableSleep,
    }: { sleep?: (ms: number, signal?: AbortSignal) => Promise<void> } = {},
): Promise<void> => {
    let converted = false;

    for (;;) {
        let wait: number | null = null;

        await run({
            ...handlers,
            onRefusal: (refusal) => {
                wait = busyRetryAfter(refusal);

                if (wait === null && !converted) {
                    wait = convertingRetryAfter(refusal);
                    converted = wait !== null;
                }

                return wait !== null || (handlers.onRefusal?.(refusal) ?? false);
            },
        });

        if (wait === null) {
            return;
        }

        handlers.onBusyWait?.(wait);
        await sleep(wait * 1000, signal);
        handlers.onBusyWait?.(null);
    }
};

const readRefusal = async (
    res: Response,
): Promise<{ error: PlanRevisionStaleError | null; proxy: ProxyProblem | null }> => {
    try {
        const parsed: unknown = await res.json();

        return { error: asToolError(parsed), proxy: asProxyProblem(parsed, res.headers) };
    } catch {
        return { error: null, proxy: null };
    }
};

export const isSessionGone = ({
    status,
    error,
}: {
    status: number;
    error: ToolError | null;
}): boolean =>
    status === 404 && error?.error === 'not_found' && error.pointer === '/conversation_id';

export const isSignInRequired = ({
    status,
    proxy,
}: {
    status: number;
    proxy?: ProxyProblem | null;
}): boolean => status === 401 && proxy?.code === SIGN_IN_REQUIRED;

/** A state read refused for a reason the page acts on. `http` is the refusal as a stream request
 *  would have heard it, for a stream that reads the state. */
export type StateRefusal = {
    refusal: 'session_gone' | 'sign_in_required' | 'unconvertible';
    http: StreamRefusal;
};

export const isStateRefusal = (answer: ConversationRead | StateRefusal): answer is StateRefusal =>
    'refusal' in answer;

export const STATE_READ_ATTEMPTS = 3;

export const readState = async (
    conversationId: string,
    since: number,
    signal?: AbortSignal,
    sleep: (ms: number, signal?: AbortSignal) => Promise<void> = abortableSleep,
): Promise<ConversationRead | StateRefusal | null> => {
    const query = new URLSearchParams({ conversation_id: conversationId, since: String(since) });

    for (let attempt = 1; ; attempt += 1) {
        let res: Response;

        try {
            res = await fetch(`/api/studio/state?${query}`, { signal });

            if (res.ok) {
                return (await res.json()) as ConversationRead;
            }
        } catch (error) {
            if ((error as Error).name === 'AbortError') {
                throw error;
            }

            return null;
        }

        const { error, proxy } = await readRefusal(res);
        const http: StreamRefusal = {
            status: res.status,
            detail: error?.detail ?? null,
            error,
            ...(proxy && { proxy }),
        };

        if (isSessionGone(http)) {
            return { refusal: 'session_gone', http };
        }

        if (isSignInRequired(http)) {
            return { refusal: 'sign_in_required', http };
        }

        if (isConversationUnconvertible(http)) {
            return { refusal: 'unconvertible', http };
        }

        const transient =
            res.status === 503 &&
            (error?.error === 'transient_unavailable' || proxy?.code === 'transient_unavailable');

        if (!transient || attempt >= STATE_READ_ATTEMPTS) {
            return null;
        }

        const seconds = error?.retry_after_seconds ?? proxy?.retryAfterSeconds ?? 1;

        await sleep(Math.max(1, seconds) * 1000, signal);
    }
};

/** `retry` says a later read may succeed. `detail` is the harness's words for a refusal it gave. */
export type PlaceOptionsRead =
    | { kind: 'options'; options: PlaceOption[]; truncated: boolean }
    | {
          kind: 'failed';
          status: number | null;
          code: string | null;
          detail: string | null;
          retry: boolean;
      };

export const placesOptionsOf = (
    body: unknown,
    componentId: string,
    role: string,
): PlacesOptions | null => {
    const record = asRecord(body);
    const options = record?.['options'];

    if (
        !record ||
        record['component_id'] !== componentId ||
        record['role'] !== role ||
        !Array.isArray(options)
    ) {
        return null;
    }

    return {
        component_id: componentId,
        role,
        options: options.flatMap((entry: unknown): PlaceOption[] => {
            const option = asRecord(entry);
            const id = option?.['id'];
            const label = option?.['label'];

            return typeof id === 'string' && id !== '' && typeof label === 'string'
                ? [{ id, label }]
                : [];
        }),
        truncated: record['truncated'] === true,
    };
};

// A wider span would make the years picker list thousands of years.
const FIRST_OFFER_YEAR = 1900;
const LAST_OFFER_YEAR = 2200;

const isWhole = (value: unknown): value is number =>
    typeof value === 'number' && Number.isInteger(value);

const isYear = (value: unknown): value is number =>
    isWhole(value) && value >= FIRST_OFFER_YEAR && value <= LAST_OFFER_YEAR;

const windowOfferOf = (value: unknown): WindowOffer | null => {
    const record = asRecord(value);
    const start = record?.['start_year'];
    const end = record?.['end_year'];
    const first = record?.['first_year'];
    const last = record?.['last_year'];
    const missing: unknown = record?.['missing_years'] ?? [];
    const missingYears = Array.isArray(missing) ? missing.filter(isWhole) : [];

    if (
        !isYear(start) ||
        !isYear(end) ||
        !isYear(first) ||
        !isYear(last) ||
        first > last ||
        start < first ||
        end > last ||
        start > end ||
        (record?.['single'] === true && start !== end) ||
        !Array.isArray(missing) ||
        missingYears.length !== missing.length
    ) {
        return null;
    }

    return {
        start_year: start,
        end_year: end,
        first_year: first,
        last_year: last,
        ...(missingYears.length > 0 && { missing_years: missingYears }),
        ...(record?.['single'] === true && { single: true }),
    };
};

const placesOfferOf = (value: unknown): PlacesOffer[] => {
    const record = asRecord(value);
    const role = record?.['role'];
    const multiple = record?.['multiple'];
    const chosen = record?.['chosen'];

    if (typeof role !== 'string' || typeof multiple !== 'boolean' || !Array.isArray(chosen)) {
        return [];
    }

    const places = chosen.flatMap((entry: unknown): PlaceOption[] => {
        const place = asRecord(entry);
        const id = place?.['id'];
        const label = place?.['label'];

        return typeof id === 'string' && typeof label === 'string' ? [{ id, label }] : [];
    });

    if (places.length !== chosen.length) return [];

    const max = record?.['max'];
    const label = asRecord(record?.['label']);
    const word = (form: keyof PlacesLabel): string | undefined => {
        const value = label?.[form];

        return typeof value === 'string' && value.trim() !== '' ? value : undefined;
    };
    const singular = word('singular');
    const plural = word('plural');

    return [
        {
            role,
            multiple,
            chosen: places,
            ...(typeof max === 'number' && Number.isInteger(max) && max >= 1 && { max }),
            ...((singular || plural) && {
                label: { ...(singular && { singular }), ...(plural && { plural }) },
            }),
        },
    ];
};

/** A frame's or stored card's `card_changes`, narrowed. A part that fails is dropped and the others
 *  stand. Null without a `spec_id`. */
export const cardChangesOf = (value: unknown): CardChanges | null => {
    const record = asRecord(value);
    const specId = record?.['spec_id'];

    if (!record || typeof specId !== 'string' || specId === '') return null;

    const window = record['window'] == null ? null : windowOfferOf(record['window']);
    const places = Array.isArray(record['places']) ? record['places'].flatMap(placesOfferOf) : [];

    return {
        spec_id: specId,
        ...(window && { window }),
        ...(places.length > 0 && { places }),
    };
};

// A read the caller aborted ends in silence. A timeout aborts with a TimeoutError, which reads as
// no answer.
const isAbort = (error: unknown): boolean => error instanceof Error && error.name === 'AbortError';

/** Spends no prompt. A refusal that says `do_not_retry` is final whatever its status. */
export const runPlaceOptions = async (
    conversationId: string,
    componentId: string,
    role: string,
    signal?: AbortSignal,
    sleep: (ms: number, signal?: AbortSignal) => Promise<void> = abortableSleep,
    converted = false,
): Promise<PlaceOptionsRead> => {
    const query = new URLSearchParams({
        conversation_id: conversationId,
        component_id: componentId,
        role,
    });
    let res: Response;

    try {
        res = await fetch(`/api/studio/places?${query}`, { signal });
    } catch (error) {
        if (isAbort(error)) throw error;

        console.warn('places read failed', { componentId, role, error });

        return { kind: 'failed', status: null, code: null, detail: null, retry: true };
    }

    if (res.ok) {
        let body: unknown;

        try {
            body = await res.json();
        } catch (error) {
            if (isAbort(error)) throw error;

            body = null;
        }

        const read = placesOptionsOf(body, componentId, role);

        if (!read) {
            console.warn('places read answered outside the contract', {
                componentId,
                role,
                members: Object.keys(asRecord(body) ?? {}),
            });
        }

        return read
            ? { kind: 'options', options: read.options, truncated: read.truncated }
            : { kind: 'failed', status: res.status, code: null, detail: null, retry: true };
    }

    const { error, proxy } = await readRefusal(res);
    const converting = convertingRetryAfter({ status: res.status, detail: null, error });

    if (converting !== null && !converted) {
        await sleep(converting * 1000, signal);

        return runPlaceOptions(conversationId, componentId, role, signal, sleep, true);
    }

    return {
        kind: 'failed',
        status: res.status,
        code: error?.constraint_id ?? error?.error ?? proxy?.code ?? null,
        detail: error?.detail ?? null,
        retry: error?.retry !== 'do_not_retry' && refusalRetryable(null, res.status),
    };
};

export class CompositionRefusal extends Error {
    readonly status: number;
    readonly error: ToolError | null;
    readonly proxy: ProxyProblem | null;

    constructor(status: number, error: ToolError | null, proxy: ProxyProblem | null) {
        super(error?.detail ?? `the canvas edit was refused: HTTP ${status}`);
        this.name = 'CompositionRefusal';
        this.status = status;
        this.error = error;
        this.proxy = proxy;
    }
}

/** For a `remove`, the harness has taken the card off already, or never had it. */
export const isNoBlock = (refusal: CompositionRefusal): boolean =>
    refusal.status === 404 &&
    refusal.error?.error === 'not_found' &&
    refusal.error.pointer === '/operations/component_id';

export const isStaleRevision = (refusal: CompositionRefusal): boolean =>
    refusal.status === 409 &&
    refusal.error?.error === 'edit_conflict' &&
    refusal.error.retry === 'refresh_then_retry' &&
    !refusal.error.constraint_id;

export const mutateComposition = async (
    conversationId: string,
    operations: MutationOperation[],
    expectedRevision?: number,
    compositionId?: string,
): Promise<CompositionManifest> => {
    const body: CompositionMutation = {
        kind: 'composition.mutate',
        schema_version: 1,
        conversation_id: conversationId,
        ...(compositionId !== undefined ? { composition_id: compositionId } : {}),
        operations,
        ...(expectedRevision !== undefined ? { expected_revision: expectedRevision } : {}),
    };

    const res = await fetch('/api/studio/composition', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
    });

    if (!res.ok) {
        const { error, proxy } = await readRefusal(res);

        throw new CompositionRefusal(res.status, error, proxy);
    }

    return (await res.json()) as CompositionManifest;
};

export type CancelAnswer = 'stopped' | 'moved' | 'unanswered';

const refusesTurnIndex = (body: unknown): boolean => {
    const detail = asRecord(body)?.['detail'];

    return (
        Array.isArray(detail) &&
        detail.some((entry) => {
            const loc = asRecord(entry)?.['loc'];

            return Array.isArray(loc) && loc.at(-1) === 'turn_index';
        })
    );
};

/**
 * Stops the conversation's in-flight stream. `turnIndex` names the turn to stop, and null stops
 * whatever turn runs. A `turn_moved` answer that names the turn sent met the turn's claim mid-way,
 * so the cancel goes once more. A harness from before `turn_index` refuses the member, and the
 * cancel goes again without it. Best-effort and bounded: it always settles within `timeoutMs` in
 * all, because queued turns wait on it.
 */
export const cancelTurn = async (
    conversationId: string,
    turnIndex: number | null = null,
    timeoutMs: number = STOP_GRACE_MS,
): Promise<CancelAnswer> => {
    const signal = AbortSignal.timeout(timeoutMs);
    const send = (index: number | null) => {
        const body: CancelRequest = {
            kind: 'turn.cancel',
            schema_version: 1,
            conversation_id: conversationId,
            ...(index !== null && { turn_index: index }),
        };

        return fetch('/api/studio/cancel', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
            signal,
        });
    };

    const answerOf = async (res: Response): Promise<[CancelAnswer, unknown]> => {
        if (!res.ok) {
            return ['unanswered', null];
        }

        const body = res.status === 200 ? asRecord(await res.json().catch(() => null)) : null;

        return body?.['code'] === 'turn_moved' ? ['moved', body['turn_index']] : ['stopped', null];
    };

    try {
        let res = await send(turnIndex);

        if (
            res.status === 422 &&
            turnIndex !== null &&
            refusesTurnIndex(
                await res
                    .clone()
                    .json()
                    .catch(() => null),
            )
        ) {
            res = await send(null);
        }

        const [answer, latest] = await answerOf(res);

        if (answer === 'moved' && latest === turnIndex) {
            return (await answerOf(await send(turnIndex)))[0];
        }

        return answer;
    } catch {
        // A timeout lands here too. Closing the stream also stops the turn.
        return 'unanswered';
    }
};

export type ComponentRead = LiveCard & { catalog_version: string };

const readComponentBody = async (
    componentId: string,
    revision: number,
): Promise<Record<string, unknown> | null> => {
    try {
        const res = await fetch(
            `/api/studio/components/${encodeURIComponent(componentId)}?revision=${revision}`,
        );

        if (!res.ok) {
            console.warn('component revision read failed', {
                componentId,
                revision,
                status: res.status,
            });

            return null;
        }

        const body = asRecord(await res.json());

        if (!COMPONENT_ID.test(componentId)) return body ?? null;

        const drawn = asRecord(body?.payload);
        const chart = asRecord(drawn?.chart);
        const drawing = asRecord(chart?.resolved_payload);

        return body?.id === componentId &&
            body.revision === revision &&
            drawing?.component_id === componentId &&
            drawing.revision === revision
            ? {
                  ...chart,
                  resolved_payload: describedPayload(drawing, body.description, drawn?.rows),
                  warnings: warningsOf(body.warnings),
              }
            : null;
    } catch (error) {
        console.warn('component revision read failed', { componentId, revision, error });

        return null;
    }
};

export const readComponent = async (
    componentId: string,
    revision: number,
): Promise<ComponentRead | null> => {
    const body = await readComponentBody(componentId, revision);

    const payload = asRecord(body?.['resolved_payload']);
    const facts = asRecord(body?.['fact_summary']);
    const catalog = body?.['catalog_version'];

    return payload && facts && Array.isArray(facts['series'])
        ? {
              component_id: componentId,
              revision,
              catalog_version: typeof catalog === 'string' ? catalog : '',
              payload,
              fact_summary: facts as ComponentRead['fact_summary'],
              ...periodFieldsOf(body ?? {}),
              ...(COMPONENT_ID.test(componentId) && { warnings: warningsOf(body?.['warnings']) }),
          }
        : null;
};

/**
 * A `component.revised` frame may leave its payload out. Null on any failure, and the card keeps
 * what it has.
 */
export const fetchComponentRevision = async (
    componentId: string,
    revision: number,
): Promise<Pick<ComponentRead, 'payload' | 'warnings'> | null> => {
    const body = await readComponentBody(componentId, revision);
    const payload = asRecord(body?.['resolved_payload']);

    return payload
        ? {
              payload,
              ...(COMPONENT_ID.test(componentId) && { warnings: warningsOf(body?.['warnings']) }),
          }
        : null;
};
