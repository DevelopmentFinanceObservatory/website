/**
 * The site's editable copy, for pages and components (`loadSiteCopy`).
 *
 * Each process holds one copy in memory (`createCmsCopy` in copy.ts). It
 * starts from the copy file `CMS_COPY_FILE` names when no Sanity project is
 * set, else from the snapshot `pnpm build` wrote, or under `next dev` from
 * the copy file in the repository (`startingFile` in setting.ts), and with
 * SANITY_PROJECT_ID set a render that finds it older than a minute starts
 * one read of Sanity beside it. A page takes the copy as it stands and never
 * waits on Sanity. The root layout's revalidate period renders a prerendered
 * page again from the copy once a minute while the page is visited.
 *
 * A server reads Sanity once at startup too (`startCmsCopy`). `next build`
 * renders from the snapshot and asks Sanity nothing.
 *
 * A page's own copy comes through `loadPageCopy`, which in draft mode reads
 * the drafts on each render (draft.ts). Metadata and link previews read the
 * published copy (`loadSiteCopy`), since a preview shows the page.
 */

import 'server-only';

import { readFileSync } from 'node:fs';
import path from 'node:path';

import { PHASE_PRODUCTION_BUILD } from 'next/constants.js';
import { perspectiveCookieName } from '@sanity/preview-url-secret/constants';
import { cookies, draftMode } from 'next/headers.js';
import { cache } from 'react';

import { libraryEnabled } from '../library/enabled.ts';
import { type Card, SITE_CARD, SITE_NAME } from '../site.ts';

import {
    cdnImageUrl,
    type Copies,
    documentsOf,
    IMAGE_PATH,
    type SiteCopy,
    siteCopyOf,
} from './content.ts';
import { type CmsCopy, type CmsCopyStatus, createCmsCopy } from './copy.ts';
import { copyStatus } from './copyStatus.ts';
import { type DraftCopy, draftClient, draftCopies, perspectiveOf, readDrafts } from './draft.ts';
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

// The address of each image a copy this process held shows, a few for each
// publish, on globalThis as the copy is. A page rendered from an earlier
// copy, the build's prerender included, is served until its next render, and
// its images stay at their addresses.
const HELD_IMAGES = Symbol.for('dfo.cms.heldImages');
const heldImages = ((globalThis as { [HELD_IMAGES]?: Set<string> })[HELD_IMAGES] ??=
    new Set<string>());

/** This process's copy, its images added to heldImages. */
const currentCopy = (): Copies => {
    const copies = cmsCopy().current();
    const images = [
        copies.siteSettings.shareImage,
        ...copies.publication.map(({ cover }) => cover),
    ];

    images.forEach((image) => image && heldImages.add(image.src));

    return copies;
};

/** Whether a copy this process held shows the image at `src`, a path under
 *  IMAGE_PATH with its query, for the image route (imageRoute.ts). */
export const isHeldImage = (src: string): boolean => {
    currentCopy();

    return heldImages.has(src);
};

/**
 * Starts this process's copy and reads Sanity beside it, giving up after
 * `timeoutMs`, for `register()` in src/instrumentation.ts. It throws when the
 * file the copy starts from is missing or refused. The promise never rejects.
 */
export const startCmsCopy = (timeoutMs: number): Promise<void> => {
    const reading = cmsCopy().read(timeoutMs);

    // The read has started and not ended, so this holds the starting copy's
    // images without starting another read.
    currentCopy();

    return reading;
};

/** This process's copy for GET /api/cms/copy, after the read that is due or
 *  running (copyStatus.ts). It throws as `startCmsCopy` does. */
export const cmsCopyStatus = (): Promise<CmsCopyStatus> => copyStatus(cmsCopy());

/**
 * Ends a production server that has no copy to start from. Next answers
 * every request with 500 after register() throws, so the server exits, and
 * the revision fails to start. It sits here, outside src/instrumentation.ts,
 * whose edge build flags a call to process.exit.
 */
export const exitWithoutCopy = (error: unknown): never => {
    console.error(error);

    return process.exit(1);
};

/**
 * The site's copy as this process holds it. It throws when the file it
 * starts from is missing or refused. `cache` makes the header, the footer
 * and the page of one render share a single copy.
 */
export const loadSiteCopy = cache((): SiteCopy => siteCopyOf(currentCopy()));

/**
 * The copy of this render: the copy in memory, or in draft mode with
 * SANITY_READ_TOKEN set, the drafts (draft.ts). A read of the drafts that
 * fails logs `cms_draft_read_failed` and gives the copy in memory.
 */
export const loadDraft = cache(async (): Promise<DraftCopy> => {
    const copies = currentCopy();
    const client = draftClient(cmsConfig());

    if (!client || !(await draftMode()).isEnabled) {
        return { copies, refused: [], unread: false };
    }

    const perspective = perspectiveOf((await cookies()).get(perspectiveCookieName)?.value);

    try {
        return draftCopies(copies, await readDrafts(client, perspective));
    } catch (error) {
        console.warn(
            JSON.stringify({
                severity: 'WARNING',
                message: 'cms_draft_read_failed',
                reason: error instanceof Error ? error.message : String(error),
            }),
        );

        return { copies, refused: [], unread: true };
    }
});

/** The copy a page and its header and footer show (`loadDraft`). It throws
 *  as `loadSiteCopy` does. */
export const loadPageCopy = cache(async (): Promise<SiteCopy> =>
    siteCopyOf((await loadDraft()).copies),
);

// The headline each page's card shows (shareCard.tsx): the hero of Home and
// About, and the heading of each other page whose copy the CMS holds.
const headlines = (copy: SiteCopy) => ({
    home: copy.home.hero.lines,
    about: copy.about.hero.lines,
    publications: [copy.publicationsPage.title],
    'ai-policy': [copy.aiPolicy.title],
    data: [copy.dataPage.title],
    sources: [copy.sourcesPage.title],
    roadmap: [copy.roadmapPage.title],
    library: [copy.library.title],
    studio: [copy.studio.title],
});

/** A page whose link preview shows a card under its own headline. */
export type CardPage = keyof ReturnType<typeof headlines>;

// The page whose headline the card of `page` shows. While LIBRARY_ENABLED is
// off the Library's card is the site's, as an artifact's is, so the image
// says nothing the page would not.
const drawn = <Page extends string>(page: Page): Page | 'home' =>
    page === 'library' && !libraryEnabled() ? 'home' : page;

/** The headline of the card src/app/page-card/[page] draws for `page`, or
 *  null for a name that is not a CardPage. */
export const cardHeadline = (page: string): readonly string[] | null => {
    const all = new Map(Object.entries(headlines(loadSiteCopy())));

    return all.has(page) ? (all.get(drawn(page)) ?? null) : null;
};

/**
 * The card a page shows in a link preview, with the alternative text of
 * what it serves: the share image of the site settings, or the card drawn
 * under the headline of `page`. While Sanity's CDN fails to serve a share
 * image the route draws the card, under the share image's text.
 */
export const siteCard = (page: CardPage = 'home'): Card => {
    const copy = loadSiteCopy();

    return {
        ...SITE_CARD,
        url: `/page-card/${page}`,
        alt: copy.shareImage?.alt ?? `${SITE_NAME}: ${headlines(copy)[drawn(page)].join(' ')}`,
    };
};

// How long Sanity's CDN has to answer with the whole share image.
const SHARE_IMAGE_TIMEOUT_MS = 5_000;

/**
 * The site settings' share image as a PNG from Sanity's CDN, at the link
 * preview's size, or null without one, without a project, or when the CDN
 * does not answer with a PNG in time. The service that shows a link preview
 * fetches its image, and a visitor's browser never does, so the server asks
 * Sanity's CDN itself, for shareCard.tsx.
 */
export const loadShareImage = async (): Promise<ArrayBuffer | null> => {
    const image = currentCopy().siteSettings.shareImage;
    const sanity = cmsConfig();
    const [file = '', query = ''] = image?.src.slice(`${IMAGE_PATH}/`.length).split('?') ?? [];
    const address = sanity && image && cdnImageUrl(file, query && `?${query}`, sanity);

    if (!address) {
        return null;
    }

    try {
        const answer = await fetch(`${address}&fm=png`, {
            cache: 'no-store',
            signal: AbortSignal.timeout(SHARE_IMAGE_TIMEOUT_MS),
        });

        if (answer.ok && answer.headers.get('content-type') === 'image/png') {
            return await answer.arrayBuffer();
        }

        await answer.body?.cancel();
        throw new Error(`Sanity's CDN answered HTTP ${answer.status}`);
    } catch (error) {
        console.warn(
            JSON.stringify({
                severity: 'WARNING',
                message: 'cms_share_image_failed',
                reason: error instanceof Error ? error.message : String(error),
            }),
        );

        return null;
    }
};
