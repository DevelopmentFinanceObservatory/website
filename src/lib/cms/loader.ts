/**
 * The site's editable copy, read from Sanity on the server.
 *
 * The read is one GROQ query against the dataset's published documents,
 * cached under CMS_TAG for REVALIDATE_SECONDS. `POST /api/cms/revalidate`
 * expires the tag when Sanity reports a publish. Each instance keeps its own
 * cache, so on an instance the report did not reach the copy is as old as
 * the period and the page that holds it allow. A prerendered page is served
 * from the cache for `expireTime` seconds (next.config.ts) and past that
 * renders before it answers, which makes three minutes with the period. A
 * dynamic page is handed the cached read whatever its age while Next reads
 * again behind it, so loadSiteCopy reads again itself past MAX_READ_AGE_MS.
 *
 * Every render goes through the cached read, whether the CMS is on, off or
 * failing, so every page that shows the copy carries the tag and the period.
 * A page prerendered by a build with no Sanity variables is rendered again
 * on a server that has them, before its first answer once it is older than
 * `expireTime`, and a page rendered while Sanity is down is rendered again
 * once it answers.
 *
 * Each document of the answer goes through its reader (`readDocument` in
 * content.ts). A document that passes replaces the instance's earlier
 * version of it, and a document that is refused or missing keeps that
 * version and logs `cms_copy_refused`. Before its first good read an
 * instance holds the copy file's documents (COPY_FILE).
 *
 * Without SANITY_PROJECT_ID the cached read makes no request and the site
 * renders the copy file. A failed read is cached like a good one, so an
 * instance with an entry asks a Sanity that is down once per period, and
 * renders that start together on an empty cache each ask. It logs a warning
 * and serves the last copy this instance read.
 */

import 'server-only';

import { readFileSync } from 'node:fs';
import path from 'node:path';

import { unstable_cache } from 'next/cache.js';
import { PHASE_PRODUCTION_BUILD } from 'next/constants.js';
import { cache } from 'react';

import {
    type Copies,
    type DocumentId,
    documentOf,
    documentsOf,
    queryUrl,
    readDocument,
    SITE_COPY_QUERY,
    type SiteCopy,
    siteCopyOf,
} from './content.ts';

export const CMS_TAG = 'cms';

const REVALIDATE_SECONDS = 60;

// The copy is on every page. A slower answer holds up the render.
const READ_TIMEOUT_MS = 3000;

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

// How old a cached read may be when a render uses it, which is the age
// `expireTime` allows a prerendered page.
const MAX_READ_AGE_MS = 120_000;

/** What the cached read holds: the copies Sanity's answer gave, or why
 *  there is none, and when Sanity was asked. */
type Read =
    | { state: 'read'; copies: Copies; at: number }
    | { state: 'off' }
    | { state: 'failed'; at: number };

// The copy file, run from the repository's root as `next build`, `next dev`
// and `node --test` are.
const COPY_FILE = path.join(process.cwd(), 'src/lib/cms/test/fixtures/copy.ndjson');

let fileCopies: Copies | null = null;

/** The copy file's documents, read once. Throws when one is missing or
 *  refused, since the site then has no copy of it to show. */
const copiesOfFile = (): Copies => {
    if (fileCopies) {
        return fileCopies;
    }

    const documents = documentsOf(readFileSync(COPY_FILE, 'utf8'));
    const read = <Id extends DocumentId>(id: Id): Copies[Id] => {
        const result = readDocument(id, documentOf(documents, id));

        if (!result.ok) {
            const { field, reason } = result.refusal;

            throw new Error(`cms: the copy file's ${id} is refused at ${field} (${reason})`);
        }

        return result.copy;
    };

    fileCopies = {
        homePage: read('homePage'),
        navigation: read('navigation'),
        siteSettings: read('siteSettings'),
    };

    return fileCopies;
};

// The last copies this instance read.
let lastGood: Copies | null = null;

/** Each document's copy from Sanity's answer, over `previous`: a document
 *  that passes its reader replaces its earlier copy, and one that is refused
 *  or missing keeps it and logs the refusal. */
const takeDocuments = (documents: unknown[], previous: Copies): Copies => {
    const take = <Id extends DocumentId>(id: Id): Copies[Id] => {
        const read = readDocument(id, documentOf(documents, id));

        if (read.ok) {
            return read.copy;
        }

        console.error(
            JSON.stringify({
                severity: 'ERROR',
                message: 'cms_copy_refused',
                document: id,
                field: read.refusal.field,
                reason: read.refusal.reason,
            }),
        );

        return previous[id];
    };

    return {
        homePage: take('homePage'),
        navigation: take('navigation'),
        siteSettings: take('siteSettings'),
    };
};

/**
 * The read behind the cache. It resolves on every path, because a throw
 * would leave the cache without an entry and the render without the tag and
 * the period: `null` (the CMS is off) asks nothing, and a failure is logged
 * here and stored as `failed`.
 *
 * The catch also takes an error Next throws to steer a render, which Next's
 * guide hands back with `unstable_rethrow`. None reaches it: inside
 * `unstable_cache` Next does not stop a render for a fetch, and loadSiteCopy
 * reads again outside it only in a render on a server (`building`). Next's
 * `unstable_rethrow` comes from next/navigation, which the webhook's route
 * cannot load, and the build fails on it.
 */
const readCopy = async (url: string | null): Promise<Read> => {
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

        // A 200 without a list of documents is an answer to another question.
        if (
            typeof body !== 'object' ||
            body === null ||
            !('result' in body) ||
            !Array.isArray(body.result)
        ) {
            throw new Error('Sanity answered without a list of documents');
        }

        // Remembered here as well as in loadSiteCopy, because a refresh
        // in the background stores an answer no render has read.
        lastGood = takeDocuments(body.result, lastGood ?? copiesOfFile());

        return { state: 'read', copies: lastGood, at: Date.now() };
    } catch (error) {
        console.warn('cms: the read failed, serving the last copy read', error);

        return { state: 'failed', at: Date.now() };
    }
};

// The key names the shape of the entry (`Read`), so an entry a build with
// another shape left in .next/cache is not handed to this one.
const cachedRead = unstable_cache(readCopy, ['cms-site-copies'], {
    revalidate: REVALIDATE_SECONDS,
    tags: [CMS_TAG],
});

// Whether `next build` is rendering. A build is handed a read of any age
// from the cache an earlier build left, and a fetch outside the cache there
// marks the page dynamic. The pages a build renders are past `expireTime`
// when a server starts, so they render again before their first answer.
const building = (): boolean => process.env.NEXT_PHASE === PHASE_PRODUCTION_BUILD;

// The read again of an old entry that is under way, which renders that
// start together share. Next also refreshes the entry behind each of them,
// so a number of renders that find an old entry together ask Sanity one
// more time than their number, and wait up to READ_TIMEOUT_MS while Sanity
// is slow.
let reading: Promise<Read> | null = null;

const readAgain = (url: string | null): Promise<Read> =>
    (reading ??= readCopy(url).finally(() => {
        reading = null;
    }));

/**
 * The site's copy. A failed or refused read of Sanity serves the last copy
 * that passed, and it throws only when the copy file is missing or refused
 * (copiesOfFile), which the tests of the copy file rule out. `cache` makes
 * the header, the footer and the page of one render share a single call.
 */
export const loadSiteCopy = cache(async (): Promise<SiteCopy> => {
    const config = cmsConfig();
    const url = config ? queryUrl(config, SITE_COPY_QUERY) : null;
    let read = await cachedRead(url);

    // A dynamic render is handed a cached read of any age, so an old one is
    // read again before the render goes on.
    if (!building() && read.state !== 'off' && Date.now() - read.at > MAX_READ_AGE_MS) {
        read = await readAgain(url);
    }

    if (read.state === 'off') {
        return siteCopyOf(copiesOfFile());
    }

    if (read.state === 'read') {
        lastGood = read.copies;
    }

    return siteCopyOf(lastGood ?? copiesOfFile());
});
