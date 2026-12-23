import 'server-only';

import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { after } from 'next/server';
import { cache } from 'react';

import { getLibraryComponent, sharesBackendFor } from '@/lib/chat/shareStore';
import type { Component } from '@/lib/components/client';
import { COMPONENT_ID } from '@/lib/components/paths';
import { pageOpenGraph, SITE_ORIGIN } from '@/lib/site';

import { artifactPath, type LibraryArtifact } from './artifact';
import { libraryPageData, type LibraryPageData } from './chartData';
import { citedBy } from './citableAddress';
import { componentCards } from './citation';

// Link unfurlers give up on a slow image.
const PREVIEW_WAIT_MS = 3_000;

/** What `artifact`'s page draws. `component` is the component it shows, null
 *  for one that cannot be read, or undefined for a share drawn by its embed. */
type ArtifactData = LibraryPageData & { component?: Component | null };

/**
 * What `artifact`'s page, its metadata and its preview picture read of it,
 * once per request. When it is `withdrawn`, none of them gives any of the
 * artifact's text, which can state the data's figures. `open` says whether
 * the Library is open, so the page is the address to cite, and `seenRevision`
 * is a revision of the share's record the reader has seen. The `preview`
 * picture waits `PREVIEW_WAIT_MS` and reads no component's chart.
 */
export const artifactData = cache(
    async (
        artifact: LibraryArtifact,
        open: boolean,
        seenRevision: number,
        preview = false,
    ): Promise<ArtifactData> => {
        const { shareId, cardCites } = artifact;

        if (!COMPONENT_ID.test(shareId)) {
            return libraryPageData(
                sharesBackendFor(await headers()),
                artifact,
                SITE_ORIGIN,
                citedBy(shareId, open ? artifact : null),
                {
                    deadlineMs: preview ? PREVIEW_WAIT_MS : undefined,
                    waitUntil: after,
                    seenRevision,
                },
            );
        }

        const read = await getLibraryComponent(
            shareId,
            preview ? { expand: false, deadlineMs: PREVIEW_WAIT_MS } : {},
        );
        const withdrawn = read === 'withdrawn';
        const component = withdrawn ? null : read;

        return {
            withdrawn,
            component,
            charts: [],
            drawn: componentCards(component, cardCites),
            embedText: null,
        };
    },
);

/** The metadata of `artifact`'s page, from the read its page makes
 *  (`artifactData`). A page whose data was withdrawn takes the site's own
 *  title, description and card, and asks search engines to drop it. While the
 *  Library is not `open`, admins see each artifact under its own title,
 *  unindexed. The card is opengraph-image.tsx, beside the page. */
export const artifactMetadata = async (
    artifact: LibraryArtifact,
    open: boolean,
    seenRevision: number,
): Promise<Metadata> => {
    const unindexed = { robots: { index: false, follow: false } };

    if ((await artifactData(artifact, open, seenRevision)).withdrawn) {
        return unindexed;
    }

    const { title, description, slug } = artifact;

    return {
        title: `${title} — DFO Library`,
        description,
        alternates: { canonical: artifactPath(slug) },
        openGraph: pageOpenGraph({ title, description, image: null }),
        ...(open ? {} : unindexed),
    };
};
