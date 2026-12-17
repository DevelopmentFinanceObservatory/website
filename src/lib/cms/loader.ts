/**
 * The site's editable copy, for pages and components (`loadSiteCopy`).
 *
 * Each process holds one copy in memory (`createCmsCopy` in copy.ts). It
 * starts from the copy file `CMS_COPY_FILE` names, else from the snapshot
 * `pnpm build` wrote, or under `next dev` from the copy file in the
 * repository (`startingFile` in setting.ts), and with
 * SANITY_PROJECT_ID set a request that finds it older than a minute starts
 * one read of Sanity beside it. A page takes the copy as it stands and never
 * waits on Sanity. The root layout's revalidate period renders a prerendered
 * page again from the copy once a minute while the page is visited.
 *
 * A server reads Sanity once at startup too (`startCmsCopy`). `next build`
 * renders from the snapshot and asks Sanity nothing.
 */

import 'server-only';

import { readFileSync } from 'node:fs';
import path from 'node:path';

import { PHASE_PRODUCTION_BUILD } from 'next/constants.js';
import { cache } from 'react';

import { documentsOf, type SiteCopy, siteCopyOf } from './content.ts';
import { type CmsCopy, type CmsCopyStatus, createCmsCopy } from './copy.ts';
import { copyStatus } from './copyStatus.ts';
import { cmsConfig, COPY_FILE, SNAPSHOT_FILE, startingFile } from './setting.ts';

// Next bundles each route apart, and each bundle loads its own copy of this
// module, so the copy lives on globalThis: one per process, one read a
// minute, and every route on one copy.
const COPY = Symbol.for('dfo.cms.copy');

const building = () => process.env.NEXT_PHASE === PHASE_PRODUCTION_BUILD;

/** The documents the copy starts from (`startingFile` in setting.ts). A
 *  relative path resolves against the repository's root for `next build`,
 *  `next dev` and `node --test`, and the standalone server's own directory in
 *  the image. */
const startingDocuments = (): unknown[] => {
    const file = startingFile();

    try {
        return documentsOf(readFileSync(file, 'utf8'));
    } catch (error) {
        const hint = `run pnpm build, or set CMS_COPY_FILE to ${COPY_FILE}`;

        throw new Error(`cms: no copy to start from at ${file}: ${hint}`, { cause: error });
    }
};

const cmsCopy = (): CmsCopy =>
    ((globalThis as { [COPY]?: CmsCopy })[COPY] ??= createCmsCopy({
        documents: startingDocuments(),
        startedFrom: startingFile() === path.resolve(SNAPSHOT_FILE) ? 'snapshot' : 'file',
        sanity: building() ? null : cmsConfig(),
    }));

/**
 * Starts this process's copy and reads Sanity beside it, giving up after
 * `timeoutMs`, for `register()` in src/instrumentation.ts. It throws when the
 * file the copy starts from is missing or refused. The promise never rejects.
 */
export const startCmsCopy = (timeoutMs: number): Promise<void> => cmsCopy().read(timeoutMs);

/** This process's copy for GET /api/cms/copy, after the read that is due or
 *  running (copyStatus.ts). It throws as `startCmsCopy` does. */
export const cmsCopyStatus = (): Promise<CmsCopyStatus> => copyStatus(cmsCopy());

/**
 * The site's copy as this process holds it. It throws when the file it
 * starts from is missing or refused. `cache` makes the header, the footer
 * and the page of one render share a single copy.
 */
export const loadSiteCopy = cache((): SiteCopy => siteCopyOf(cmsCopy().current()));
