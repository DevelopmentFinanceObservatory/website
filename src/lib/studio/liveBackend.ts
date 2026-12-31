/**
 * The server's read of one stored component revision from dfo-apis, which a
 * share's live cards are checked against before the share is made. A cmp_
 * card's exact saved drawing comes from the first-party
 * `GET {apis}/internal/presentation/components/{id}/legacy`
 * (src/lib/components/legacyDrawing.ts), through `apisFirstPartyFetch`, which
 * carries the site's proof. A share slot's card has the read's shape, so
 * `componentReadOf` and `drawnFrame` read it too.
 *
 * Every failure is a `BackendError` whose `code` is machine-readable, either
 * one of this module's own codes or the code of dfo-apis' refusal. Nothing
 * else of a refusal (its detail, its headers) leaves this module.
 *
 * No database or path-alias dependency, so `node --test` imports it directly.
 */

import { apisFirstPartyFetch } from '../apisAuth.ts';
import { asRecord } from '../asRecord.ts';
import type { CardRef, FrameRef } from '../chat/widgets.ts';
import { ComponentError, readComponent as readV2Component } from '../components/client.ts';
import { readLegacyDrawing } from '../components/legacyDrawing.ts';
import { COMPONENT_ID } from '../components/paths.ts';
import type { Warning } from '../search/v2/types.ts';
import { warningsOf } from '../search/v2/warnings.ts';

type UnknownRecord = Record<string, unknown>;

export type LiveBackend = {
    apisBase: string;
    fetch: typeof fetch;
    // The fetch for the first-party `/internal/*` reads; unset,
    // `apisFirstPartyFetch`, which carries the site's proof.
    firstPartyFetch?: typeof fetch;
    // Bounds every call made with this backend.
    signal?: AbortSignal;
};

/** dfo-apis' closed fact summary of one revision (`FactSummaryModel`), as far
 *  as the site reads it. A coordinate is null where the series has no value
 *  for that axis. */
export type LiveFactSummary = {
    series: {
        id: string;
        label: string;
        coordinates: Record<string, string | null>;
        point_count: number;
        first_value: string | null;
        last_value: string | null;
    }[];
    series_cut: number;
    window: { start: string; end: string } | null;
    unit: string | null;
};

/**
 * A card as dfo-apis resolved it: one revision's payload envelope
 * (`resolved_payload`) and fact summary, from a component read or a share
 * slot, which have the same shape. The envelope's `provenance` names the
 * frame the card stands on and the series a rolling period left out.
 */
export type LiveCard = {
    component_id: string;
    revision: number;
    payload: UnknownRecord;
    fact_summary: LiveFactSummary;
    // Absent where the read names none, which leaves them unknown.
    warnings?: Warning[];
} & PeriodFields;

export type PeriodMode = 'fixed' | 'rolling';
export type PeriodGrain = 'year' | 'month' | 'day';

/** What a component read says of its window: whether it moves with new data,
 *  its first and last period in its grain, that grain, and N for a window
 *  that is the latest N periods. Each is absent where the read gave none or
 *  a value outside these forms; the two ends only together. */
export type PeriodFields = {
    period_mode?: PeriodMode;
    period_start?: string;
    period_end?: string;
    latest_periods?: number;
    period_grain?: PeriodGrain;
};

/** The period fields of a component read's body. */
export const periodFieldsOf = (body: UnknownRecord): PeriodFields => {
    const {
        period_mode: mode,
        period_start: start,
        period_end: end,
        latest_periods: count,
        period_grain: grain,
    } = body;

    return {
        ...(mode === 'fixed' || mode === 'rolling' ? { period_mode: mode } : {}),
        ...(typeof start === 'string' && typeof end === 'string'
            ? { period_start: start, period_end: end }
            : {}),
        ...(typeof count === 'number' && Number.isInteger(count) && count >= 1
            ? { latest_periods: count }
            : {}),
        ...(grain === 'year' || grain === 'month' || grain === 'day'
            ? { period_grain: grain }
            : {}),
    };
};

/** A card and the frame its stored intent names. */
export type DrawnCard = { card: LiveCard; frame: FrameRef | null };

/** What a failed back-end call came to. `status` is the HTTP status of a
 *  refusal, and absent when no response arrived or it could not be read.
 *  `retryable` says whether a retry can outlive the refusal. */
export class BackendError extends Error {
    readonly code: string;
    readonly status?: number;
    readonly retryable: boolean;

    constructor(code: string, status?: number, retryable = false) {
        super(`live share back end: ${code}`);
        this.name = 'BackendError';
        this.code = code;
        this.status = status;
        this.retryable = retryable;
    }
}

/** `backend` with every call it makes ended after `ms` milliseconds, or when
 *  it already had a signal that ends sooner. */
export const bounded = (backend: LiveBackend, ms: number): LiveBackend => ({
    ...backend,
    signal: AbortSignal.any([AbortSignal.timeout(ms), ...(backend.signal ? [backend.signal] : [])]),
});

const asFrameRef = (value: unknown): FrameRef | null => {
    const record = asRecord(value);
    const specId = record?.['spec_id'];
    const contentVersion = record?.['content_version'];

    return typeof specId === 'string' && specId && typeof contentVersion === 'string'
        ? { spec_id: specId, content_version: contentVersion }
        : null;
};

// A component read and a share slot's card alike carry `resolved_payload`.
const cardOf = (body: UnknownRecord): LiveCard => {
    const payload = asRecord(body['resolved_payload']);
    const facts = asRecord(body['fact_summary']);

    if (
        typeof body['component_id'] !== 'string' ||
        !Number.isInteger(body['revision']) ||
        !payload ||
        !facts
    ) {
        throw new BackendError('backend_invalid');
    }

    return {
        component_id: body['component_id'],
        revision: body['revision'] as number,
        payload,
        // dfo-apis' closed fact summary, passed on as it came.
        fact_summary: facts as LiveFactSummary,
        ...periodFieldsOf(body),
        ...(Array.isArray(body['warnings']) && { warnings: warningsOf(body['warnings']) }),
    };
};

// The frame a card was drawn on is the first input of its envelope's
// provenance. The read's `stored_intent.frame_ref` is the stored revision's
// own frame, which can differ from the one drawn.
export const drawnFrame = (card: LiveCard): FrameRef | null => {
    const inputs = asRecord(card.payload['provenance'])?.['inputs'];

    return asFrameRef(Array.isArray(inputs) ? inputs[0] : undefined);
};

/** A body in dfo-apis' component read shape: the card, with the frame its
 *  stored intent names. A share slot's card has this shape too. */
export const componentReadOf = (body: UnknownRecord): DrawnCard => ({
    card: cardOf(body),
    frame: asFrameRef(asRecord(body['stored_intent'])?.['frame_ref']),
});

/** One stored revision, with the frame its stored intent names. */
const storedDrawing = async (backend: LiveBackend, ref: CardRef): Promise<UnknownRecord> => {
    try {
        return await readLegacyDrawing(
            {
                base: backend.apisBase,
                fetch: backend.firstPartyFetch ?? apisFirstPartyFetch,
                signal: backend.signal,
            },
            ref.component_id,
            ref.revision,
        );
    } catch (error) {
        if (error instanceof ComponentError) {
            throw new BackendError(error.code, error.status, error.retryable);
        }
        throw error;
    }
};

export const readComponent = async (backend: LiveBackend, ref: CardRef): Promise<DrawnCard> =>
    componentReadOf(await storedDrawing(backend, ref));

/** The `period_mode` of one stored revision. `missing` when the read has no
 *  `period_mode`, and `unknown` when it names neither value. */
export const readPeriodMode = async (
    backend: LiveBackend,
    ref: CardRef,
): Promise<PeriodMode | 'missing' | 'unknown'> => {
    if (COMPONENT_ID.test(ref.component_id)) {
        const response = await readV2Component(
            { base: backend.apisBase, fetch: backend.fetch, signal: backend.signal },
            ref.component_id,
            { revision: ref.revision },
        );

        if (!response?.component.dataset) return 'missing';

        return response.component.sourceVersion ? 'fixed' : 'unknown';
    }

    const read = await storedDrawing(backend, ref);
    const mode = read['period_mode'];

    if (mode === undefined || mode === null) {
        return 'missing';
    }

    return mode === 'fixed' || mode === 'rolling' ? mode : 'unknown';
};
