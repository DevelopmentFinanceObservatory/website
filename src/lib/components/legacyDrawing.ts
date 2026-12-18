import { asRecord } from '../asRecord.ts';
import { type ComponentBackend } from './client.ts';
import { COMPONENT_ID, componentPath, legacyComponentId } from './paths.ts';

/** Route 18 serves this projection only when the original public drawing is exact. */
export const readLegacyDrawing = async (
    backend: ComponentBackend,
    id: string,
    revision?: number,
): Promise<Record<string, unknown> | null> => {
    const canonical = COMPONENT_ID.test(id);
    const legacy = id.startsWith('cmp_') && legacyComponentId(id);

    if (!canonical && !legacy) return null;
    if (revision !== undefined && (!Number.isSafeInteger(revision) || revision < 1)) return null;

    const headers = new Headers({ accept: 'application/json' });
    backend.nameCaller?.(headers);
    const signal = AbortSignal.any([
        AbortSignal.timeout(3_000),
        ...(backend.signal ? [backend.signal] : []),
    ]);
    const read = (path: string) =>
        backend.fetch(new URL(path, backend.base), {
            cache: 'no-store',
            redirect: 'manual',
            headers,
            signal,
        });
    const query = new URLSearchParams({
        view: 'legacy',
        ...(revision === undefined ? {} : { revision: String(revision) }),
    });

    try {
        let response = await read(`${componentPath(id)}?${query}`);

        if (legacy && response.status === 308) {
            const location = response.headers.get('location');
            const match = /^\/v2\/components\/(comp_[0-9A-HJKMNP-TV-Z]{26})\?(.+)$/.exec(
                location ?? '',
            );

            await response.body?.cancel();

            if (!match?.[1] || !match[2]) return null;

            const redirected = new URLSearchParams(match[2]);
            const aliasRevision = redirected.get('revision');

            if (
                redirected.get('view') !== 'legacy' ||
                redirected.getAll('view').length !== 1 ||
                [...redirected.keys()].some((key) => key !== 'view' && key !== 'revision') ||
                (revision === undefined
                    ? aliasRevision !== null
                    : !aliasRevision ||
                      !/^[1-9][0-9]{0,9}$/.test(aliasRevision) ||
                      redirected.getAll('revision').length !== 1)
            ) {
                return null;
            }

            response = await read(`${componentPath(match[1])}?${redirected}`);
        }

        if (!response.ok) {
            await response.body?.cancel();

            return null;
        }

        const body = asRecord(await response.json());

        return body &&
            (!legacy || body.component_id === id) &&
            (revision === undefined || !legacy || body.revision === revision) &&
            asRecord(body.resolved_payload) &&
            asRecord(body.fact_summary)
            ? body
            : null;
    } catch {
        return null;
    }
};
