/**
 * The site's editable copy, for pages and components (`loadSiteCopy`).
 *
 * Each process holds one copy in memory (`createCmsCopy` in copy.ts). It
 * starts from the copy file's documents (COPY_FILE), and with
 * SANITY_PROJECT_ID set a request that finds it older than a minute starts
 * one read of Sanity beside it. A page takes the copy as it stands and never
 * waits on Sanity. The root layout's revalidate period renders a prerendered
 * page again from the copy once a minute while the page is visited.
 *
 * `next build` renders from the copy file and asks Sanity nothing.
 */

import 'server-only';

import { readFileSync } from 'node:fs';
import path from 'node:path';

import { PHASE_PRODUCTION_BUILD } from 'next/constants.js';
import { cache } from 'react';

import { documentsOf, type SiteCopy, siteCopyOf } from './content.ts';
import { type CmsCopy, createCmsCopy } from './copy.ts';

type CmsConfig = { projectId: string; dataset: string };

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

// The copy file, run from the repository's root as `next build`, `next dev`
// and `node --test` are.
const COPY_FILE = path.join(process.cwd(), 'src/lib/cms/test/fixtures/copy.ndjson');

// Next bundles each route apart, and each bundle loads its own copy of this
// module, so the copy lives on globalThis: one per process, one read a
// minute, and every route on one copy.
const COPY = Symbol.for('dfo.cms.copy');

const cmsCopy = (): CmsCopy =>
    ((globalThis as { [COPY]?: CmsCopy })[COPY] ??= createCmsCopy({
        documents: documentsOf(readFileSync(COPY_FILE, 'utf8')),
        sanity: process.env.NEXT_PHASE === PHASE_PRODUCTION_BUILD ? null : cmsConfig(),
    }));

/**
 * The site's copy as this process holds it. It throws only when the copy
 * file is missing or refused, which the tests of the copy file rule out.
 * `cache` makes the header, the footer and the page of one render share a
 * single copy.
 */
export const loadSiteCopy = cache((): SiteCopy => siteCopyOf(cmsCopy().current()));
