import type { Assumption, DatasetIdentityEntry, EntityGroup, Operation } from './types';
import type { SearchShareMode } from './searchShareRequest';

export type SearchShareRef = {
    partIndex: number;
    variableText: string | null;
    specId: string;
    identity: unknown;
    entityGroups: Record<string, EntityGroup> | null;
    operations: Operation[];
    // Null for a share stored without assumptions.
    assumptions: Assumption[] | null;
    // The part's own entry, which the replay posts. Null for a share
    // stored before shares kept it.
    entry?: DatasetIdentityEntry | null;
    contentVersion: string | null;
    // The file a snapshot captured and pinned. Null for a live share, and
    // for a snapshot stored before digests were kept.
    artifactDigest: string | null;
    // The `/v2` version a snapshot captured, equal to contentVersion. Absent
    // for a share captured on the v1 path.
    version?: string;
};

export type SearchShare = {
    id: string;
    mode: SearchShareMode;
    query: string;
    createdAt: string;
    refs: SearchShareRef[];
    // 2 for a v2 answer's share (versionShare.ts), whose refs name identity
    // version 2 datasets; absent for a share the v1 page made.
    identityVersion?: 2;
    /** A historical share projected onto the v2 version routes. */
    historical?: true;
    /** The site's metadata read resolved each available captured pair. */
    canonicalSnapshot?: true;
    // A v2 answer's share only: the v1 snapshot form of the same versions
    // (dfo-apis writes both), which the v1 page reads when
    // V2_VERSIONS_ENABLED is off.
    v1Refs?: SearchShareRef[];
};
