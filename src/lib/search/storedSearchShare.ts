import { apisCall } from '@/lib/apis/call';
import { getPublicShareComponent, getShare } from '@/lib/chat/shareStore';
import { COMPONENT_ID } from '@/lib/components/paths';
import { setApisCaller } from '@/lib/proxy/caller';
import { SHARE_ID, SharesError } from '@/lib/chat/apisShares';
import { searchApiBase } from '@/lib/searchApi';
import { datasetsFetch } from './datasetsFetch.ts';
import { readPinnedVersion } from './pinnedVersionRead.ts';
import { savedCalculationReader } from './savedCalculationRead.ts';
import { searchV2Enabled } from './searchV2Setting.ts';
import { SEARCH_SHARE_MAX_PARTS } from './searchShareRequest.ts';
import { searchShareOf } from './searchSharePayload.ts';
import type { SearchShare } from './searchShare.ts';

/** A search share by id, or null for no share or a share of another kind. */
export const getSearchShare = async (
    id: string,
    request?: Request,
): Promise<SearchShare | null> => {
    if (COMPONENT_ID.test(id)) {
        const component = await getPublicShareComponent(id);
        const answer = component?.answer;

        if (!component || !answer) return null;

        return {
            id,
            mode: answer.mode,
            query: answer.query,
            createdAt: component.createdAt,
            identityVersion: 2,
            ...(answer.mode === 'snapshot' && { canonicalSnapshot: true }),
            refs: answer.parts.map((part) => {
                const snapshot = 'artifact_digest' in part ? part : null;

                return {
                    partIndex: part.part_index,
                    variableText: part.question,
                    specId: part.dataset,
                    identity: null,
                    entityGroups: null,
                    operations: [],
                    assumptions: null,
                    contentVersion: snapshot?.version ?? null,
                    artifactDigest: snapshot?.artifact_digest ?? null,
                    ...(snapshot && { version: snapshot.version }),
                };
            }),
        };
    }

    if (!SHARE_ID.test(id)) return null;

    const record = await getShare(id);
    const share = record && searchShareOf(record);

    if (!share || !searchV2Enabled()) return share;

    const projected: SearchShare = { ...share, identityVersion: 2, historical: true };

    return request && projected.mode === 'snapshot'
        ? resolveSearchShareSnapshot(projected, request)
        : projected;
};

/** Resolve historical snapshot refs once per distinct pair before the browser reads them.
 *  An unavailable pair keeps its place and has no readable version. */
const resolveSearchShareSnapshot = async (
    share: SearchShare,
    request: Request,
): Promise<SearchShare> => {
    if (share.refs.length > SEARCH_SHARE_MAX_PARTS) {
        throw new SharesError('backend_invalid');
    }

    const base = searchApiBase();
    const deadline = AbortSignal.any([request.signal, AbortSignal.timeout(20_000)]);
    const headers = new Headers();
    setApisCaller(headers, request.headers, 'website');
    const read = (path: string, init?: RequestInit) =>
        apisCall(datasetsFetch, `${base}${path}`, {
            ...init,
            headers,
            signal: deadline,
            cache: 'no-store',
        });
    const reference = savedCalculationReader(base, request.headers);
    const resolve = async (dataset: string, version: string) => {
        const resolved = await readPinnedVersion({ dataset, version }, base, read, (pair) =>
            reference(pair, deadline),
        ).catch(() => null);
        if (resolved?.kind === 'refusal') await resolved.response.body?.cancel();

        return resolved?.kind === 'facts' ? resolved.pair : null;
    };
    const requested = new Map<string, ReturnType<typeof resolve>>();
    const refs = await Promise.all(
        share.refs.map(async (ref) => {
            const version = ref.contentVersion;
            const unavailable = { ...ref, version: undefined, contentVersion: null };

            if (!version || (ref.version && ref.version !== version)) return unavailable;

            const key = JSON.stringify([ref.specId, version]);
            let result = requested.get(key);
            if (!result) {
                result = resolve(ref.specId, version);
                requested.set(key, result);
            }

            const resolved = await result;
            if (!resolved) return unavailable;

            return {
                ...ref,
                specId: resolved.dataset,
                contentVersion: resolved.version,
                version: resolved.version,
            };
        }),
    );

    return { ...share, refs, canonicalSnapshot: true };
};
