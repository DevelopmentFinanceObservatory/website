import { getPublicShareComponent, getShare } from '@/lib/chat/shareStore';
import { COMPONENT_ID } from '@/lib/components/paths';
import { SHARE_ID } from '@/lib/chat/apisShares';
import { searchShareOf } from './searchSharePayload.ts';
import type { SearchShare } from './searchShare.ts';

/** A search share by id, or null for no share or a share of another kind. */
export const getSearchShare = async (id: string): Promise<SearchShare | null> => {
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

    return record && searchShareOf(record);
};
