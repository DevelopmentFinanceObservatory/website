import { asRecord } from '../asRecord.ts';
import {
    type ComponentBackend,
    ComponentError,
    logDrawingFailure,
    refusal,
    send,
} from './client.ts';
import { COMPONENT_ID, LEGACY_CARD_ID, legacyDrawingPath, savedRevision } from './paths.ts';

/** The reply must name the exact original card and revision. A canonical component id can
 * name an original card through its mapping. */
export const legacyDrawingOf = (
    value: unknown,
    id: string,
    revision?: number,
): Record<string, unknown> | null => {
    const body = asRecord(value);
    const payload = asRecord(body?.resolved_payload);
    const card = body?.component_id;
    const original = body?.revision;

    return body &&
        typeof card === 'string' &&
        LEGACY_CARD_ID.test(card) &&
        typeof original === 'number' &&
        savedRevision(String(original)) === original &&
        (COMPONENT_ID.test(id) ||
            (card === id && (revision === undefined || original === revision))) &&
        payload?.component_id === card &&
        payload.revision === original &&
        asRecord(body.fact_summary)
        ? body
        : null;
};

/** Read an original drawing through the first-party route and surface its refusal to the caller. */
export const readLegacyDrawing = async (
    backend: ComponentBackend,
    id: string,
    revision?: number,
): Promise<Record<string, unknown>> => {
    if (
        (!COMPONENT_ID.test(id) && !LEGACY_CARD_ID.test(id)) ||
        (revision !== undefined && savedRevision(String(revision)) !== revision)
    ) {
        throw new ComponentError('request_invalid', 400);
    }

    const query = revision === undefined ? '' : `?revision=${revision}`;

    try {
        const response = await send(backend, `${legacyDrawingPath(id)}${query}`, {
            redirect: 'error',
            signal: AbortSignal.any([
                AbortSignal.timeout(3_000),
                ...(backend.signal ? [backend.signal] : []),
            ]),
        });

        if (!response.ok) throw await refusal(response);

        const body = legacyDrawingOf(await response.json().catch(() => null), id, revision);

        if (!body) throw new ComponentError('backend_invalid', response.status);

        return body;
    } catch (error) {
        if (!(error instanceof ComponentError && error.status === 404))
            logDrawingFailure(id, error);

        throw error;
    }
};
