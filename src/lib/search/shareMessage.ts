/**
 * What the share box says when a link cannot be made. Kept apart from the
 * component so `node --test` imports it directly.
 */

import { asRecord } from '../asRecord.ts';
import type { SearchShareMode } from './searchClient';

// A snapshot captures the data first, and the platform can refuse that
// capture for reasons an immediate retry won't fix. Each message says so and
// offers the live link, which materialises nothing.
const PIN_UNAVAILABLE =
    "The data platform isn't keeping new permanent copies right now, so a snapshot link can't be made. Share it as live data instead, or try a snapshot later.";

const REFUSALS: Record<string, string> = {
    // The capture could not be pinned, so the snapshot would expire.
    pin_refused:
        "The data platform couldn't keep a permanent copy of this result, so a snapshot link would stop working. Share it as live data instead.",
    // The pin door is pinning nothing right now.
    pin_unavailable: PIN_UNAVAILABLE,
    // A v2 snapshot's keep, which dfo-apis' shares door makes, refused for
    // now: the pin budget is spent or the keep did not finish.
    service_unavailable: PIN_UNAVAILABLE,
    over_ceiling:
        'This result is too large to capture as a snapshot. Share it as live data instead, or narrow the search first.',
    spec_not_exportable:
        "This result describes a family of series rather than specific ones, so there's nothing to capture yet. Share it as live data instead.",
    member_not_resolvable:
        "The data platform can't capture this result right now. Share it as live data instead.",
};

// A version the share names that dfo-apis cannot serve, in either mode, by
// the `frame_unavailable` cause (`code:cause`): an expired version is drawn
// again on route 8; a withdrawn, unknown or quarantined one is unavailable.
const UNAVAILABLE: Record<string, string> = {
    'frame_unavailable:expired':
        'The version of the data this result was drawn from has expired. Ask the question again to draw it on the latest version, then share.',
    frame_unavailable: "This data isn't available to share any more.",
};

/** A share `POST /api/share` did not make. */
export type ShareRefused = {
    /** The platform's refusal code, as `code:cause` when it names a cause, or
     *  null when the answer names none. */
    refused: string | null;
    /** Whether asking again can succeed: false only where the answer says so. */
    retryable: boolean;
    /** The route's own sentence for the reader. */
    detail: string | null;
};

/** What `answer`, the body of a refusal of `POST /api/share`, says, with the
 *  platform `code` the caller read from it. Null reads as no answer, which is
 *  worth a retry. */
export const shareRefused = (answer: unknown, code: string | null): ShareRefused => {
    const body = asRecord(answer);
    const detail = body?.['detail'];

    return {
        refused: code,
        retryable: body?.['retryable'] !== false,
        detail: typeof detail === 'string' && detail ? detail : null,
    };
};

/** The share box's sentence for a refusal. Only one a retry can outlive asks
 *  for a retry. */
export const shareFailureText = (
    mode: SearchShareMode,
    { refused, retryable, detail }: ShareRefused,
): string => {
    const known =
        refused &&
        (UNAVAILABLE[refused] ??
            UNAVAILABLE[refused.split(':')[0]!] ??
            (mode === 'snapshot' ? REFUSALS[refused] : undefined));

    if (known) return known;

    if (mode === 'snapshot' && refused && !retryable) {
        return "The data platform couldn't capture this result. Share it as live data instead.";
    }

    return retryable
        ? (detail ?? "Couldn't create the link. Try again.")
        : 'A link cannot be made for this answer.';
};
