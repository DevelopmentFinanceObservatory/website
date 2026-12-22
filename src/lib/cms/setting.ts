/**
 * Where the site's copy comes from: `SANITY_PROJECT_ID` names the Sanity
 * project, else `CMS_COPY_FILE` names a copy file, else there is none. It
 * imports nothing from Next, so `scripts/cms-snapshot.ts` can use it.
 */

import path from 'node:path';

export type CmsConfig = { projectId: string; dataset: string };

export type CmsSetting = { sanity: CmsConfig } | { file: string } | null;

// Whether a malformed project id or dataset has been reported.
let warned = false;

/** The project and dataset to read, or null while the CMS is off. Both are
 *  set by the environment and neither is a secret. A project id or dataset
 *  Sanity could not have issued turns the CMS off and is logged once. */
export const cmsConfig = (
    env: Record<string, string | undefined> = process.env,
): CmsConfig | null => {
    const projectId = env.SANITY_PROJECT_ID?.trim();
    const dataset = env.SANITY_DATASET?.trim() || 'production';

    if (!projectId) {
        return null;
    }

    // Sanity's own alphabets, checked because both land in a hostname and a path.
    if (/^[a-z0-9]+$/.test(projectId) && /^[a-z0-9_-]{1,64}$/.test(dataset)) {
        return { projectId, dataset };
    }

    if (!warned) {
        warned = true;
        console.warn('cms: SANITY_PROJECT_ID or SANITY_DATASET is malformed, so the CMS is off');
    }

    return null;
};

/** Sanity, a copy file, or null. A malformed project id is null, so a build
 *  with one fails in place of snapshotting the copy file. */
export const cmsSetting = (env: Record<string, string | undefined> = process.env): CmsSetting => {
    if (env.SANITY_PROJECT_ID?.trim()) {
        const sanity = cmsConfig(env);

        return sanity && { sanity };
    }

    const file = env.CMS_COPY_FILE?.trim();

    return file ? { file } : null;
};

/** The copy file in the repository, relative to its root. */
export const COPY_FILE = 'src/lib/cms/test/fixtures/copy.ndjson';

/** The snapshot `pnpm build` writes and a production server starts from,
 *  relative to the repository's root and to the standalone server, beside
 *  which the trace puts it (next.config.ts). Outside `.next`, which
 *  `next build` empties. */
export const SNAPSHOT_FILE = '.cms-snapshot/copy.ndjson';

export const CMS_UNCONFIGURED = `set a well-formed SANITY_PROJECT_ID, or CMS_COPY_FILE to ${COPY_FILE}`;

/**
 * The file a process's copy starts from, resolved against the working
 * directory. `next build` takes the snapshot alone. A server without a
 * Sanity project takes `CMS_COPY_FILE` when it is set, and otherwise a
 * server takes the snapshot in production and the copy file in the
 * repository under `next dev` and `node --test`. With a project, the copy
 * file `just` exports for every recipe is left aside, so a production
 * server starts from the snapshot of the dataset it reads.
 */
export const startingFile = (env: Record<string, string | undefined> = process.env): string => {
    if (env.NEXT_PHASE === 'phase-production-build') {
        return path.resolve(SNAPSHOT_FILE);
    }

    const fallback = env.NODE_ENV === 'production' ? SNAPSHOT_FILE : COPY_FILE;
    const file = cmsConfig(env) ? undefined : env.CMS_COPY_FILE?.trim();

    return path.resolve(file || fallback);
};
