import 'server-only';

import { headers } from 'next/headers';
import { cache } from 'react';

import { getLibraryComponent, sharesBackendFor } from '@/lib/chat/shareStore';
import type { Component } from '@/lib/components/client';
import { COMPONENT_ID } from '@/lib/components/paths';

import type { LibraryArtifact } from './artifact';
import { everyCardWithdrawn } from './chartData';

const shareWithdrawn = cache(async (shareId: string, cites: number) =>
    everyCardWithdrawn(sharesBackendFor(await headers()), shareId, { cites }),
);

/**
 * What `artifact`'s page draws: `withdrawn` when dfo-apis withdrew everything
 * it shows, and the page, its metadata and its preview picture then give none
 * of the artifact's text, which can state the data's figures. Else its
 * component, null for one that cannot be read, or undefined for a share drawn
 * by its embed. No answer from dfo-apis is not a withdrawal. Without `expand`
 * no chart of a component is read. One check per request, however many readers.
 */
export const artifactData = async (
    { shareId, cardCites }: Pick<LibraryArtifact, 'shareId' | 'cardCites'>,
    { expand = true }: { expand?: boolean } = {},
): Promise<Component | 'withdrawn' | null | undefined> => {
    if (COMPONENT_ID.test(shareId)) {
        return getLibraryComponent(shareId, { expand });
    }

    return (await shareWithdrawn(shareId, cardCites.length)) ? 'withdrawn' : undefined;
};
