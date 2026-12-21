import { apisCall } from '../apis/call.ts';
import { asRecord } from '../asRecord.ts';
import { type ComponentBackend } from './client.ts';
import { COMPONENT_ID, legacyDrawingPath } from './paths.ts';

const CARD_ID = /^cmp_[0-9A-HJKMNP-TV-Z]{26}$/;

/**
 * The exact saved drawing of a public component mapped from a v1 card, in the
 * card format: `GET /internal/presentation/components/{id}/legacy`, which takes
 * the comp_ id or the card's cmp_ id and answers with no redirect. The route
 * is first-party, so `backend.fetch` must carry the proof (`apisFirstPartyFetch`).
 * Null on any refusal, and for a body that names another card or revision.
 */
export const readLegacyDrawing = async (
    backend: ComponentBackend,
    id: string,
    revision?: number,
): Promise<Record<string, unknown> | null> => {
    const canonical = COMPONENT_ID.test(id);

    if (!canonical && !CARD_ID.test(id)) return null;
    if (revision !== undefined && (!Number.isSafeInteger(revision) || revision < 1)) return null;

    const headers = new Headers({ accept: 'application/json' });
    backend.nameCaller?.(headers);
    const query = revision === undefined ? '' : `?revision=${revision}`;

    try {
        const response = await apisCall(
            backend.fetch,
            new URL(`${legacyDrawingPath(id)}${query}`, backend.base),
            {
                cache: 'no-store',
                redirect: 'error',
                headers,
                signal: AbortSignal.any([
                    AbortSignal.timeout(3_000),
                    ...(backend.signal ? [backend.signal] : []),
                ]),
            },
        );

        if (!response.ok) {
            await response.body?.cancel();

            return null;
        }

        const body = asRecord(await response.json());

        return body &&
            (canonical || body.component_id === id) &&
            (revision === undefined || canonical || body.revision === revision) &&
            asRecord(body.resolved_payload) &&
            asRecord(body.fact_summary)
            ? body
            : null;
    } catch {
        return null;
    }
};
