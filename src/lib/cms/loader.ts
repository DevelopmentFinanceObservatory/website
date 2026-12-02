/**
 * The site's editable copy, read from Sanity on the server.
 *
 * The read is one GROQ query against the dataset's published documents,
 * cached under CMS_TAG for REVALIDATE_SECONDS. `POST /api/cms/revalidate`
 * expires the tag when Sanity reports a publish, and the period bounds how
 * old the copy can be on a server instance the report did not reach, since
 * each instance keeps its own cache.
 *
 * Every render goes through the cached read, whether the CMS is on, off or
 * failing, so every page that shows the copy carries the tag and the period.
 * A page prerendered by a build with no Sanity variables is rendered again
 * within the period on a server that has them, and a page rendered while
 * Sanity is down is rendered again once it answers.
 *
 * Without SANITY_PROJECT_ID the cached read makes no request and the site
 * renders DEFAULTS. A failed read is cached like a good one, so an instance
 * with an entry asks a Sanity that is down once per period, and renders that
 * start together on an empty cache each ask. It logs a warning and serves
 * the last copy this instance read, or DEFAULTS before its first good read.
 */

import 'server-only';

import { unstable_cache } from 'next/cache.js';
import { cache } from 'react';

import { DEFAULTS, parseSiteCopy, SITE_COPY_QUERY, type SiteCopy } from './content.ts';

export const CMS_TAG = 'cms';

const REVALIDATE_SECONDS = 60;

// The copy is on every page. A slower answer holds up the render.
const READ_TIMEOUT_MS = 3000;

// The API version is a date Sanity keeps answering as it did on that day.
const API_VERSION = 'v2025-02-19';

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

/** The query's address on the live API. The API CDN is left out because it
 *  can answer with the document as it was before the publish that expired
 *  the tag. */
export const queryUrl = ({ projectId, dataset }: CmsConfig, query: string): string =>
    `https://${projectId}.api.sanity.io/${API_VERSION}/data/query/${dataset}?${new URLSearchParams({
        query,
        perspective: 'published',
    })}`;

/** What the cached read holds: Sanity's answer, or why there is none. */
type Read = { state: 'read'; result: unknown } | { state: 'off' } | { state: 'failed' };

// The last copy this instance read.
let lastGood: SiteCopy | null = null;

/**
 * The read behind the cache. It resolves on every path, because a throw
 * would leave the cache without an entry and the render without the tag and
 * the period: `null` (the CMS is off) asks nothing, and a failure is logged
 * here and stored as `failed`.
 */
const cachedRead = unstable_cache(
    async (url: string | null): Promise<Read> => {
        if (url === null) {
            return { state: 'off' };
        }

        try {
            const res = await fetch(url, {
                cache: 'no-store',
                signal: AbortSignal.timeout(READ_TIMEOUT_MS),
            });

            if (res.status !== 200) {
                throw new Error(`Sanity answered HTTP ${res.status}`);
            }

            const body: unknown = await res.json();

            // A 200 without `result` is an answer to another question.
            if (typeof body !== 'object' || body === null || !('result' in body)) {
                throw new Error('Sanity answered without a result');
            }

            return { state: 'read', result: body.result };
        } catch (error) {
            console.warn('cms: the read failed, serving the last copy read', error);

            return { state: 'failed' };
        }
    },
    ['cms-site-copy'],
    { revalidate: REVALIDATE_SECONDS, tags: [CMS_TAG] },
);

/**
 * The site's copy. Resolves on every path and never throws. `cache` makes
 * the header, the footer and the page of one render share a single call.
 */
export const loadSiteCopy = cache(async (): Promise<SiteCopy> => {
    const config = cmsConfig();
    const read = await cachedRead(config ? queryUrl(config, SITE_COPY_QUERY) : null);

    if (read.state === 'off') {
        return DEFAULTS;
    }

    if (read.state === 'read') {
        lastGood = parseSiteCopy(read.result);
    }

    return lastGood ?? DEFAULTS;
});
