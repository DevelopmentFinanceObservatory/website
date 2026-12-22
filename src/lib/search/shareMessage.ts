/**
 * What the share box says when a link cannot be made. Kept apart from the
 * component so `node --test` imports it directly.
 */

import { asRecord } from '../asRecord.ts';
import type { SearchShareMode } from './searchClient';
import {
    isWithdrawnRefusal,
    THIS_VERSION_WITHDRAWN,
    VERSION_WITHDRAWN,
    WITHDRAWN_TEXT,
} from './withdrawn.ts';

// The sentences for a code: `retry` where asking again can succeed, which says
// so, and `final` where it cannot, which offers another way. A code without one
// of the two takes shareFailure's own sentence there.
type Sentences = { retry?: string; final?: string };

const PIN_UNAVAILABLE =
    "The data platform isn't keeping new permanent copies right now, so a snapshot link can't be made. Share it as live data instead, or try a snapshot later.";

/** A snapshot's refusals. A snapshot captures the data first, and the live
 *  link each sentence offers materialises nothing. */
export const SNAPSHOT_REFUSALS: Record<string, Sentences> = {
    // The capture could not be pinned, so the snapshot would expire.
    pin_refused: {
        final: "The data platform couldn't keep a permanent copy of this result, so a snapshot link would stop working. Share it as live data instead.",
    },
    // The pin did not happen for a reason a later try can outlive.
    pin_unavailable: { retry: PIN_UNAVAILABLE },
    // A v2 snapshot's keep, which dfo-apis' shares door makes, refused for
    // now: the pin budget is spent or the keep did not finish.
    service_unavailable: { retry: PIN_UNAVAILABLE },
    over_ceiling: {
        final: 'This result is too large to capture as a snapshot. Share it as live data instead, or narrow the search first.',
    },
    spec_not_exportable: {
        final: "This result describes a family of series rather than specific ones, so there's nothing to capture yet. Share it as live data instead.",
    },
    member_not_resolvable: {
        final: "The data platform can't capture this result. Share it as live data instead.",
    },
};

/** A version the share names that dfo-apis cannot serve, in either mode, by
 *  the `frame_unavailable` cause (`code:cause`): an expired version is drawn
 *  again on route 8, a `revoked` one was withdrawn, and an unknown or
 *  quarantined one is unavailable.
 *  VERSION_WITHDRAWN refuses the capture itself. */
export const VERSION_REFUSALS: Record<string, Sentences> = {
    'frame_unavailable:expired': {
        final: 'The version of the data this result was drawn from has expired. Ask the question again to draw it on the latest version, then share.',
    },
    'frame_unavailable:revoked': { final: THIS_VERSION_WITHDRAWN },
    frame_unavailable: { final: "This data isn't available to share any more." },
    [VERSION_WITHDRAWN]: { final: WITHDRAWN_TEXT },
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

/** The share box's sentence for a refusal, whether it asks for a retry
 *  (exactly where one can succeed, whatever the code), and whether the box
 *  offers a live link in a snapshot's place. Withdrawn data has neither: a
 *  live link would open on no data. */
export const shareFailure = (
    mode: SearchShareMode,
    { refused, retryable, detail }: ShareRefused,
): { text: string; asksRetry: boolean; offersLive: boolean } => {
    const [code, cause] = refused?.split(':') ?? [];
    const offersLive = mode === 'snapshot' && !isWithdrawnRefusal({ code, cause });
    const known = refused
        ? (VERSION_REFUSALS[refused] ??
          VERSION_REFUSALS[code!] ??
          (mode === 'snapshot' ? SNAPSHOT_REFUSALS[refused] : undefined))
        : undefined;

    if (retryable) {
        return {
            text: known?.retry ?? detail ?? "Couldn't create the link. Try again.",
            asksRetry: true,
            offersLive,
        };
    }

    return {
        text:
            known?.final ??
            (mode === 'snapshot' && refused
                ? "The data platform couldn't capture this result. Share it as live data instead."
                : 'A link cannot be made for this answer.'),
        asksRetry: false,
        offersLive,
    };
};
