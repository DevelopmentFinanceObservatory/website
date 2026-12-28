import type { ShareRecord } from '../../../chat/apisShares.ts';

export const SPEC = 'spec_0123456789abcdef0123456789abcdef';
export const CV = 'cv_0123456789abcdef0123456789abcdef';
export const DIGEST = `sha256:${'c5'.repeat(32)}`;
export const SHARE_ID = 'Ab12Cd34';

/** The payload dfo-apis stores for a share of one part on `SPEC` at `CV`. */
export const storedPayload = (mode: 'live' | 'snapshot') => {
    const snapshot = mode === 'snapshot';
    const part = {
        part_index: 0,
        spec_id: SPEC,
        entity_groups: null,
        variable_text: 'aid',
        operations: [],
        assumptions: null,
        entry: null,
    };

    return {
        identity_version: 2,
        query: 'aid to Kenya',
        version_parts: [
            {
                ...part,
                identity: { identity_version: 2, family: 'oda' },
                content_version: snapshot ? CV : null,
                artifact_digest: snapshot ? DIGEST : null,
                ...(snapshot ? { version: CV } : {}),
            },
        ],
        parts: [
            {
                ...part,
                identity: {
                    identity_version: 'spec1',
                    shape: { kind: 'statvar_schema' },
                    slots: [],
                    requested_window: { kind: 'all' },
                },
                content_version: CV,
                artifact_digest: DIGEST,
                version: CV,
            },
        ],
    };
};

export const record = (mode: 'live' | 'snapshot'): ShareRecord =>
    ({
        id: SHARE_ID,
        kind: 'search',
        mode,
        title: 'aid to Kenya',
        createdAt: '2026-12-17T00:00:00Z',
        payload: storedPayload(mode),
    }) as ShareRecord;
