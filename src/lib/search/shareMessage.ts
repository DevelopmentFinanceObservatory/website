/** Apart from the share box component so that `node --test` imports it directly. */

import { asRecord } from '../asRecord.ts';
import type { SearchShareMode } from './searchClient';
import { THIS_VERSION_WITHDRAWN, VERSION_WITHDRAWN, WITHDRAWN_TEXT } from './withdrawn.ts';

// `retry` is for a refusal where asking again can succeed, and `final` for one where it cannot.
// Without the one it needs, a code takes the general sentence of `shareFailure`.
type Sentences = { retry?: string; final?: string };

/** A live link materialises nothing, so each sentence can offer one in place of the snapshot. */
export const SNAPSHOT_REFUSALS: Record<string, Sentences> = {
    // dfo-apis could not keep the version for now: the pin budget is spent or the keep did not
    // finish.
    service_unavailable: {
        retry: "The data platform isn't keeping new permanent copies right now, so a snapshot link can't be made. Share it as live data instead, or try a snapshot later.",
    },
    member_not_resolvable: {
        final: "The data platform can't capture this result. Share it as live data instead.",
    },
};

/** Keyed by `code:cause`. An expired version is drawn again on route 8. The site reads the cause
 *  `revoked` as `VERSION_WITHDRAWN`, which without that cause refuses the capture itself. */
export const VERSION_REFUSALS: Record<string, Sentences> = {
    'frame_unavailable:expired': {
        final: 'The version of the data this result was drawn from has expired. Ask the question again to draw it on the latest version, then share.',
    },
    [`${VERSION_WITHDRAWN}:revoked`]: { final: THIS_VERSION_WITHDRAWN },
    frame_unavailable: { final: "This data isn't available to share any more." },
    [VERSION_WITHDRAWN]: { final: WITHDRAWN_TEXT },
};

export type ShareRefused = {
    /** The platform's refusal code, as `code:cause` when it names a cause. */
    refused: string | null;
    retryable: boolean;
    detail: string | null;
};

export const shareRefused = (answer: unknown, code: string | null): ShareRefused => {
    const body = asRecord(answer);
    const detail = body?.['detail'];

    return {
        refused: code,
        retryable: body?.['retryable'] !== false,
        detail: typeof detail === 'string' && detail ? detail : null,
    };
};

/** The sentence asks for a retry exactly where one can succeed, whatever the code. Withdrawn data
 *  gets no live link, which would open on no data. */
export const shareFailure = (
    mode: SearchShareMode,
    { refused, retryable, detail }: ShareRefused,
): { text: string; asksRetry: boolean; offersLive: boolean } => {
    const code = refused?.split(':')[0];
    const offersLive = mode === 'snapshot' && code !== VERSION_WITHDRAWN;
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
