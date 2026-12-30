/**
 * Datasets API document parts, built to the generated wire types so a test names only the members
 * it reads.
 */

import type { ArtifactEntryModel } from '../../v1Wire.ts';

/** One listed file; `url` and `artifact_digest` default from the digest. */
export const artifact = ({
    artifact_digest = 'sha256:test',
    ...rest
}: Pick<ArtifactEntryModel, 'rendering'> & Partial<ArtifactEntryModel>): ArtifactEntryModel => ({
    artifact_digest,
    tier: 'working',
    url: `/api/datasets/spec_a1/cv_b2/files/${artifact_digest}`,
    ...rest,
});
