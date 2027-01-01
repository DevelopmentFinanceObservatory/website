import 'server-only';

import {
    APIConnectionError,
    APIError,
    APITimeoutError,
    APIUserAbortError,
    TypeSafeClient,
    type TypeSafeClientConfig,
} from '@typesafe-ai/sdk';

import { SharesError } from '@/lib/chat/apisShares';
import { problem } from '@/lib/proxy/problem';
import { BackendError } from '@/lib/studio/liveBackend';

import {
    CHECK_DEADLINE_MS,
    type Candidate,
    EVERGREEN_FIX,
    type EvergreenDecision,
    type EvergreenRefusal,
    type EvergreenText,
    type EvergreenWarning,
    MAX_CANDIDATES,
    MODEL,
    REQUEST_CONCURRENCY,
    candidatesOf,
    decide,
    evergreenRequest,
    namesYear,
    overBudget,
} from './evergreenRule';
import { PERIOD_DEADLINE_MS, type PeriodsFound } from './periods';

export { MODEL, T_HIGH, T_KIND, T_LOW } from './evergreenRule';

/*
 * The evergreen check the publish and edit routes run on an artifact's text. It fails closed: when
 * TypeSafe cannot answer, nothing is stored, since a publish that skipped the check would show the
 * stale text the check exists to stop.
 *
 * No line logged here has the text. TypeSafe's errors echo their input, so neither their message
 * nor the SDK's logger is used.
 */

const NO_STORE = { 'Cache-Control': 'no-store' };

/**
 * A 429, a 5xx or a dropped connection gets one retry after the SDK's backoff of under a second,
 * whatever Retry-After the answer asks for, and a timeout gets none. The SDK's logger is off, since
 * its lines can contain the request.
 */
export const CLIENT_CONFIG = {
    defaultModel: MODEL,
    timeout: 5_000,
    retry: { maxRetries: 1, apiTimeoutError: false, respectRetryAfter: false },
    logLevel: 'off',
} as const satisfies TypeSafeClientConfig;

export { CHECK_DEADLINE_MS, MAX_CANDIDATES, REQUEST_CONCURRENCY } from './evergreenRule';

let shared: TypeSafeClient | undefined;

// Made at the first check that has a key. Without one the check is unavailable.
const sharedClient = (): TypeSafeClient => {
    const apiKey = process.env.TYPESAFE_API_KEY?.trim();

    if (!apiKey) {
        throw new CheckFailure('missing_key');
    }

    return (shared ??= new TypeSafeClient({ ...CLIENT_CONFIG, apiKey }));
};

/** The id on an edit and the publish key on a publish, which has no id yet. */
export type EvergreenSubject = { artifact: string } | { publishKey: string };

const warn = (message: string, fields: Record<string, unknown>) =>
    console.warn(JSON.stringify({ severity: 'WARNING', message, ...fields }));

class CheckFailure extends Error {
    readonly reason: 'unanswered' | 'model' | 'missing_key' | 'timeout';

    constructor(reason: 'unanswered' | 'model' | 'missing_key' | 'timeout') {
        super(reason);
        this.reason = reason;
    }
}

// These refuse the text itself. Every other status means the check could not run.
const refusedRequest = (error: unknown): error is APIError =>
    error instanceof APIError && (error.status === 400 || error.status === 413);

// Only the SDK's error classes are named, since its messages can contain the request.
const causeOf = (error: unknown): string => {
    if (error instanceof CheckFailure) {
        return error.reason;
    }

    if (error instanceof APITimeoutError || error instanceof APIUserAbortError) {
        return 'timeout';
    }

    if (error instanceof APIConnectionError) {
        return 'connection';
    }

    return error instanceof APIError ? 'http' : 'client';
};

/** 502 when TypeSafe refused the text, which a retry would not mend, else 503 with Retry-After. */
const unavailable = (error: unknown, subject: EvergreenSubject): Response => {
    const refused = refusedRequest(error);

    console.error(
        JSON.stringify({
            severity: 'ERROR',
            message: refused ? 'library_evergreen_refused' : 'library_evergreen_unavailable',
            ...subject,
            cause: causeOf(error),
            status: error instanceof APIError ? error.status : null,
        }),
    );

    return refused
        ? problem({
              status: 502,
              code: 'evergreen_check_refused',
              detail: 'The check that the text is evergreen refused this text. Trying again will not help.',
              retryable: false,
              headers: NO_STORE,
          })
        : problem({
              status: 503,
              code: 'evergreen_check_unavailable',
              detail: 'The check that the text is evergreen could not run. Try again in a moment.',
              retryable: true,
              headers: { ...NO_STORE, 'Retry-After': '5' },
          });
};

const judge = async (client: TypeSafeClient, candidate: Candidate, signal: AbortSignal) => {
    const { model, answers } = await client.systemOne(
        { ...evergreenRequest(candidate), model: MODEL },
        { signal },
    );

    if (model !== MODEL) {
        throw new CheckFailure('model');
    }

    return answers;
};

/** Asked only when some checked sentence names a year (`namesYear`). */
export type PeriodLookup = (signal: AbortSignal) => Promise<PeriodsFound>;

// A card not known to be fixed may roll, so a failed or late lookup counts as rolling.
const periodsFixed = async (
    lookup: PeriodLookup,
    deadline: number,
    subject: EvergreenSubject,
): Promise<boolean> => {
    const signal = AbortSignal.timeout(deadline);
    const expired = new Promise<never>((_, reject) =>
        signal.addEventListener('abort', () => reject(new CheckFailure('timeout')), {
            once: true,
        }),
    );

    try {
        const found = await Promise.race([lookup(signal), expired]);

        if (found !== 'fixed' && found !== 'rolling') {
            warn('library_period_mode_unknown', { ...subject, cause: found });
        }

        return found === 'fixed';
    } catch (error) {
        const cause =
            error instanceof CheckFailure
                ? error.reason
                : error instanceof BackendError || error instanceof SharesError
                  ? error.code
                  : 'client';

        warn('library_period_mode_unknown', { ...subject, cause });

        return false;
    }
};

export type CheckOptions = {
    mode?: 'live' | 'snapshot';
    client?: () => TypeSafeClient;
    deadline?: number;
    periods?: PeriodLookup;
};

// `REQUEST_CONCURRENCY` at a time. The first failure cancels the rest and is thrown. When
// `deadline` passes first, the check fails as a timeout, even where a request that ignored the
// cancellation still answered.
const everyCandidate = async <TResult>(
    candidates: readonly Candidate[],
    work: (candidate: Candidate, signal: AbortSignal) => Promise<TResult>,
    deadline: number,
): Promise<TResult[]> => {
    const stop = new AbortController();
    const signal = AbortSignal.any([stop.signal, AbortSignal.timeout(deadline)]);
    const results: TResult[] = new Array(candidates.length);
    let next = 0;
    let done = 0;

    const worker = async () => {
        while (next < candidates.length && !signal.aborted) {
            const at = next++;

            try {
                results[at] = await work(candidates[at], signal);
                done += 1;
            } catch (error) {
                stop.abort();

                throw error;
            }
        }
    };

    const runs = await Promise.allSettled(
        Array.from({ length: Math.min(REQUEST_CONCURRENCY, candidates.length) }, worker),
    );
    const rejected = runs.flatMap((run) => (run.status === 'rejected' ? [run.reason] : []));

    if (rejected.length > 0) {
        throw rejected.find((reason) => !(reason instanceof APIUserAbortError)) ?? rejected[0];
    }

    if (signal.aborted || done < candidates.length) {
        throw new CheckFailure('timeout');
    }

    return results;
};

export type EvergreenNotice = Omit<EvergreenWarning, 'noul'>;

export type EvergreenCheck = { refusal: Response } | { warnings: EvergreenNotice[] };

const notices = (warnings: readonly EvergreenWarning[]): EvergreenNotice[] =>
    warnings.map(({ pointer, start, end, quote, kind }) => ({ pointer, start, end, quote, kind }));

/**
 * Checks `text` one request per sentence. A snapshot's text is not checked. The refusal is one of:
 * - 400 `evergreen_too_long`, before any call, at the field that takes the text past
 *   `MAX_CANDIDATES`.
 * - 400 `not_evergreen`, with one entry in `errors` per refused sentence, and the `warnings`.
 * - 503 `evergreen_check_unavailable`, when TypeSafe cannot answer, leaves a question unanswered or
 *   answers with another model.
 * - 502 `evergreen_check_refused`, when TypeSafe refuses the text.
 *
 * When `periods` says every data card is fixed, the year rules spare the title and headings
 * (`decide`). A lookup that fails or cannot name a card's mode counts as rolling.
 */
export const evergreenCheck = async (
    text: EvergreenText,
    subject: EvergreenSubject,
    {
        mode = 'live',
        client = sharedClient,
        deadline = CHECK_DEADLINE_MS,
        periods,
    }: CheckOptions = {},
): Promise<EvergreenCheck> => {
    const candidates = candidatesOf(text);

    // A snapshot's data stays as published, so its text cannot go stale.
    if (mode === 'snapshot' || candidates.length === 0) {
        return { warnings: [] };
    }

    const over = overBudget(candidates);

    if (over) {
        return {
            refusal: problem({
                status: 400,
                code: 'evergreen_too_long',
                detail: `The text is too long to check. Keep it to ${MAX_CANDIDATES} sentences in all.`,
                retryable: false,
                headers: NO_STORE,
                extra: {
                    pointer: over.pointer,
                    limit: MAX_CANDIDATES,
                    sentences: candidates.length,
                },
            }),
        };
    }

    let decisions: EvergreenDecision[];

    try {
        const typesafe = client();
        // Started once there is a client, so a check that cannot run reads no card.
        const fixedPeriods =
            periods && candidates.some(namesYear)
                ? periodsFixed(periods, Math.min(PERIOD_DEADLINE_MS, deadline), subject)
                : Promise.resolve(false);
        const answers = await everyCandidate(
            candidates,
            (candidate, signal) => judge(typesafe, candidate, signal),
            deadline,
        );
        const context = { fixedPeriods: await fixedPeriods };

        decisions = candidates.map((candidate, at) =>
            decide(candidate, answers[at], undefined, context),
        );

        if (decisions.some((decision) => decision.outcome === 'unanswered')) {
            throw new CheckFailure('unanswered');
        }
    } catch (error) {
        return { refusal: unavailable(error, subject) };
    }

    const refusals: EvergreenRefusal[] = [];
    const warnings: EvergreenWarning[] = [];

    for (const decision of decisions) {
        if (decision.outcome === 'refused') {
            refusals.push(decision.refusal);
        } else if (decision.outcome === 'warned') {
            warnings.push(decision.warning);
        }
    }

    for (const decision of decisions) {
        if (decision.outcome === 'refused') {
            const { pointer, start, end, kind } = decision.refusal;

            warn('library_evergreen_not_evergreen', {
                ...subject,
                pointer,
                start,
                end,
                kind,
                rule: decision.rule,
                nouls: decision.score.nouls,
            });
        } else if (decision.outcome === 'warned') {
            const { pointer, start, end, kind } = decision.warning;

            warn('library_evergreen_doubt', {
                ...subject,
                pointer,
                start,
                end,
                kind,
                noul: decision.score.stale,
                nouls: decision.score.nouls,
            });
        }
    }

    const [first] = refusals;

    if (!first) {
        return { warnings: notices(warnings) };
    }

    return {
        refusal: problem({
            status: 400,
            code: 'not_evergreen',
            detail: EVERGREEN_FIX,
            retryable: false,
            headers: NO_STORE,
            extra: { pointer: first.pointer, errors: refusals, warnings: notices(warnings) },
        }),
    };
};
