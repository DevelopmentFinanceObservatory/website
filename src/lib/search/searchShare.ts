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
    // The entry the replay posts. Null for a share stored before shares kept it.
    entry?: DatasetIdentityEntry | null;
    contentVersion: string | null;
    // Null for a live share, and for a snapshot stored before digests were kept.
    artifactDigest: string | null;
    // The `/v2` version, equal to contentVersion. Absent for a share captured on the v1 path.
    version?: string;
};

export type SearchShare = {
    withdrawnParts?: number[];
    id: string;
    mode: SearchShareMode;
    query: string;
    createdAt: string;
    refs: SearchShareRef[];
    // 2 for a v2 answer's share. Absent for a share the v1 page made.
    identityVersion?: 2;
};
