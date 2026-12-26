import { asRecord } from '../asRecord.ts';

/** A current dataset or a historical selector identifier. */
export const DATASET_ID = /^(?:spec|ops)_[a-z0-9]+$/;
/** A stored version, including retained historical calculation versions. */
export const VERSION_ID = /^o?cv_[a-z0-9]+$/;
const CANONICAL_PATH = /^\/v2\/datasets\/(spec_[0-9a-f]{32})\/versions\/(cv_[0-9a-f]{32})$/;

export type PinnedPair = { dataset: string; version: string };

export const pinnedVersionPath = ({ dataset, version }: PinnedPair): string =>
    `/v2/datasets/${encodeURIComponent(dataset)}/versions/${encodeURIComponent(version)}`;

type PinnedRead =
    | { kind: 'facts'; pair: PinnedPair; body: Record<string, unknown> }
    | { kind: 'refusal'; response: Response }
    | { kind: 'unreachable' }
    | { kind: 'invalid' };

/** Read the captured pair, accepting only one same-origin 308 to a canonical version path. */
export const readPinnedVersion = async (
    pair: PinnedPair,
    base: string,
    read: (path: string, init?: RequestInit) => Promise<Response | null>,
): Promise<PinnedRead> => {
    if (!DATASET_ID.test(pair.dataset) || !VERSION_ID.test(pair.version)) {
        return { kind: 'invalid' };
    }

    const path = pinnedVersionPath(pair);
    let response = await read(path, { redirect: 'manual' });
    let expected = pair;

    if (response?.status === 308 && !response.redirected) {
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

    if (!response) return { kind: 'unreachable' };
    if (response.redirected || (response.status >= 300 && response.status < 400)) {
        await response.body?.cancel();
        return { kind: 'invalid' };
    }
    if (!response.ok) return { kind: 'refusal', response };

    const body = asRecord(await response.json().catch(() => null));

    return body?.id === expected.version && asRecord(body.dataset)?.id === expected.dataset
        ? { kind: 'facts', pair: expected, body }
        : { kind: 'invalid' };
};
