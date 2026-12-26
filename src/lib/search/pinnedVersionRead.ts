import { asRecord } from '../asRecord.ts';

/** A current dataset or a historical selector identifier. */
export const DATASET_ID = /^(?:spec|ops)_[a-z0-9]+$/;
/** A stored version, including retained historical calculation versions. */
export const VERSION_ID = /^o?cv_[a-z0-9]+$/;
const SAVED_OPS = /^ops_[0-9a-f]{32}$/;
const SAVED_OCV = /^ocv_[0-9a-f]{32}$/;
const CANONICAL_DATASET = /^spec_[0-9a-f]{32}$/;
const CANONICAL_VERSION = /^cv_[0-9a-f]{32}$/;
const CANONICAL_PATH = /^\/v2\/datasets\/(spec_[0-9a-f]{32})\/versions\/(cv_[0-9a-f]{32})$/;

export type PinnedPair = { dataset: string; version: string };
export type SavedCalculationRead = (
    pair: PinnedPair,
    signal: AbortSignal,
) => Promise<Response | null>;

export const pinnedVersionPath = ({ dataset, version }: PinnedPair): string =>
    `/v2/datasets/${encodeURIComponent(dataset)}/versions/${encodeURIComponent(version)}`;

type PinnedFailure =
    { kind: 'refusal'; response: Response } | { kind: 'unreachable' } | { kind: 'invalid' };

type PinnedRead =
    PinnedFailure | { kind: 'facts'; pair: PinnedPair; body: Record<string, unknown> };

const readDocument = async (
    response: Response | null,
): Promise<PinnedFailure | { kind: 'document'; body: Record<string, unknown> }> => {
    if (!response) return { kind: 'unreachable' };
    if (response.redirected || (response.status >= 300 && response.status < 400)) {
        await response.body?.cancel();
        return { kind: 'invalid' };
    }
    if (!response.ok) return { kind: 'refusal', response };

    const body = asRecord(await response.json().catch(() => null));

    return body ? { kind: 'document', body } : { kind: 'invalid' };
};

/** Read the captured pair. A historical calculation needs a private saved reference.
 *  An ordinary pair may follow one same-origin 308 to its canonical version. */
export const readPinnedVersion = async (
    pair: PinnedPair,
    base: string,
    read: (path: string, init?: RequestInit) => Promise<Response | null>,
    readReference?: (pair: PinnedPair) => Promise<Response | null>,
): Promise<PinnedRead> => {
    if (!DATASET_ID.test(pair.dataset) || !VERSION_ID.test(pair.version)) {
        return { kind: 'invalid' };
    }

    const calculation = pair.dataset.startsWith('ops_');
    if (calculation !== pair.version.startsWith('ocv_')) return { kind: 'invalid' };

    let expected = pair;
    if (calculation) {
        if (!SAVED_OPS.test(pair.dataset) || !SAVED_OCV.test(pair.version) || !readReference) {
            return { kind: 'invalid' };
        }
        const reference = await readReference(pair);
        const resolved = await readDocument(reference);
        if (resolved.kind !== 'document') return resolved;

        const { dataset, version } = resolved.body;
        if (
            reference?.status !== 200 ||
            Object.keys(resolved.body).length !== 2 ||
            typeof dataset !== 'string' ||
            !CANONICAL_DATASET.test(dataset) ||
            typeof version !== 'string' ||
            !CANONICAL_VERSION.test(version)
        ) {
            return { kind: 'invalid' };
        }
        expected = { dataset, version };
    }

    const path = pinnedVersionPath(expected);
    let response = await read(path, { redirect: 'manual' });
    if (!calculation && response?.status === 308 && !response.redirected) {
        const location = response.headers.get('location');
        await response.body?.cancel();

        const target = location === null ? null : URL.parse(location, base);
        const match = CANONICAL_PATH.exec(target?.pathname ?? '');
        if (
            !target ||
            target.origin !== new URL(base).origin ||
            target.href !== `${target.origin}${target.pathname}` ||
            target.pathname === path ||
            !match?.[1] ||
            !match[2]
        ) {
            return { kind: 'invalid' };
        }

        expected = { dataset: match[1], version: match[2] };
        response = await read(pinnedVersionPath(expected), { redirect: 'manual' });
    }

    const result = await readDocument(response);
    if (result.kind !== 'document') return result;

    const { body } = result;
    return (!calculation || response?.status === 200) &&
        body.id === expected.version &&
        asRecord(body.dataset)?.id === expected.dataset
        ? { kind: 'facts', pair: expected, body }
        : { kind: 'invalid' };
};
