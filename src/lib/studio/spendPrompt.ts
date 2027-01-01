import { createHash } from 'node:crypto';

import { inboxOf } from '../auth/inbox.ts';
import { countedBucket } from '../proxy/caller.ts';
import {
    refundReservation,
    reserveHit,
    type CounterDb,
    type Reservation,
} from '../proxy/limitCounter.ts';
import { problem } from '../proxy/problem.ts';
import { guestPromptAllowance, USER_DAILY_PROMPTS } from './promptAllowance.ts';
import type { ToolError } from './wire.ts';

/**
 * The Studio's prompt allowances, spent by the proxy before it forwards a turn. A signed-in user is
 * counted by the inbox their address reaches, since an email code makes a separate account for each
 * spelling of an address (`ana.silva@gmail.com`, `anasilva+1@gmail.com`). A guest is counted by
 * network address, an IPv6 one by its /56, so a cleared or private browser starts no fresh
 * allowance. Guests behind one shared address (an office, a carrier's NAT) share its allowance and
 * are asked to sign in sooner.
 *
 * Only a turn spends a prompt. An interrupt answers a pause the turn itself raised, and the harness
 * bounds how many a turn can raise.
 */

const DAY_S = 86_400;

const ADMIT_TIMEOUT_MS = 5_000;

// The harness routes the browser calls. Only `turn` spends a prompt: `resume` continues a turn
// already paid for.
const STUDIO_ROUTES = new Set([
    'turn',
    'interrupt',
    'cancel',
    'composition',
    'state',
    'places',
    'resume',
]);

/**
 * The target is built from the name returned, so no spelling of a path that the harness would
 * decode to `turn` (`%74urn`) can reach it without spending a prompt.
 */
export const studioRoute = (path: readonly string[]): string | null =>
    path.length === 1 && STUDIO_ROUTES.has(path[0]!) ? path[0]! : null;

export type Prompter = { email: string } | { address: string };

export type PromptSpend =
    { receipt: Reservation; refusal: null } | { receipt: null; refusal: ToolError };

// A signed-in key is a SHA-256 digest of the inbox, so the table has no email address.
const counterOf = (prompter: Prompter) =>
    'address' in prompter
        ? {
              key: `studio-guest:${countedBucket(prompter.address)}`,
              allowance: guestPromptAllowance(),
          }
        : {
              key: `studio-user:${createHash('sha256').update(inboxOf(prompter.email)).digest('hex')}`,
              allowance: USER_DAILY_PROMPTS,
          };

export const spendPrompt = async (db: CounterDb, prompter: Prompter): Promise<PromptSpend> => {
    const { key, allowance } = counterOf(prompter);
    const reservation = await reserveHit(db, key, allowance, DAY_S);

    if (reservation.admitted) {
        return { receipt: reservation.receipt, refusal: null };
    }

    return {
        receipt: null,
        refusal:
            'address' in prompter
                ? {
                      error: 'resource_exhausted',
                      retry: 'do_not_retry',
                      detail: `This network has used today's ${allowance} guest prompts. Sign in to keep exploring Studio. It's free.`,
                      retry_after_seconds: reservation.reset,
                  }
                : {
                      error: 'resource_exhausted',
                      retry: 'retry_after_delay',
                      detail: `You've used today's ${USER_DAILY_PROMPTS} prompts. Your allowance resets at 00:00 UTC.`,
                      retry_after_seconds: reservation.reset,
                  },
    };
};

export const refundPrompt = (db: CounterDb, receipt: Reservation): Promise<void> =>
    refundReservation(db, receipt);

/** The allowance caps model spend, so a turn whose allowance cannot be read is refused (503). */
export const admitTurn = async (
    spend: () => Promise<ToolError | null>,
    timeoutMs: number = ADMIT_TIMEOUT_MS,
): Promise<Response | null> => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let refusal: ToolError | null;

    try {
        refusal = await Promise.race([
            spend(),
            new Promise<never>((_, reject) => {
                timer = setTimeout(
                    () => reject(new Error(`no answer within ${timeoutMs} ms`)),
                    timeoutMs,
                );
            }),
        ]);
    } catch (error) {
        console.error('studio: the prompt allowance could not be read', error);

        return problem({
            status: 503,
            code: 'transient_unavailable',
            detail: 'Studio cannot check your prompt allowance right now. Try again in a minute.',
            retryable: true,
        });
    } finally {
        clearTimeout(timer);
    }

    return (
        refusal &&
        problem({
            status: 429,
            code: refusal.error,
            detail: refusal.detail,
            retryable: refusal.retry === 'retry_after_delay',
            headers: { 'Retry-After': String(refusal.retry_after_seconds) },
            extra: { retry_after_seconds: refusal.retry_after_seconds },
        })
    );
};

/**
 * Runs a turn through `forward` with its prompt spent first. The prompt comes back once, when the
 * response is not ok, since the turn never started, or when a spend lands after `admitTurn` gave up
 * on it. A caller that left (`left`) after its turn went out, and before a refusal of it, keeps the
 * charge: the harness may have the turn, which the caller can resume.
 */
export const meterTurn = async <R>(
    spend: () => Promise<{ receipt: R | null; refusal: ToolError | null }>,
    refund: (receipt: R) => Promise<void>,
    left: AbortSignal,
    forward: (
        admit: () => Promise<Response | null>,
        onUpstream: (step: 'sent' | 'refused') => void,
    ) => Promise<Response>,
    timeoutMs: number = ADMIT_TIMEOUT_MS,
): Promise<Response> => {
    let receipt: R | null = null;
    let answered = false;
    let held = false;

    const spendAndRecord = async () => {
        const result = await spend();

        if (result.receipt !== null) {
            receipt = result.receipt;

            if (answered) {
                await refund(result.receipt);
            }
        }

        return result.refusal;
    };

    const response = await forward(
        () => admitTurn(spendAndRecord, timeoutMs),
        (step) => {
            held = step === 'sent';
        },
    );

    answered = true;

    if (receipt !== null && !response.ok && !(held && left.aborted)) {
        await refund(receipt);
    }

    return response;
};
