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

/** `component` is null when it cannot be read, and undefined for a share drawn by its embed. */
type ArtifactData = LibraryPageData & { component?: Component | null };

/**
 * Once per request. When it is `withdrawn`, the page, its metadata and its preview picture give
 * none of the artifact's text, which can state the data's figures. `open` says whether the Library
 * is open, so that the page is the address to cite, and `seenRevision` is a revision of the share's
 * record the reader has seen.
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

        const read = await getLibraryComponent(shareId, preview ? PREVIEW_WAIT_MS : undefined);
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

/**
 * A page whose data was withdrawn takes the site's title, description and card, and asks search
 * engines to drop it. While the Library is not `open`, admins see each artifact under its title,
 * unindexed.
 */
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
