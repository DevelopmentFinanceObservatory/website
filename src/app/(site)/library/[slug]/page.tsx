import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { after } from 'next/server';

import EditArtifact from '@/components/organisms/Library/EditArtifact';
import LibraryArtifact from '@/components/organisms/Library/LibraryArtifact';
import WithdrawnArtifact from '@/components/organisms/Library/WithdrawnArtifact';
import { getLibraryComponent, sharesBackendFor } from '@/lib/chat/shareStore';
import { COMPONENT_ID } from '@/lib/components/paths';
import { libraryAdmin, libraryView } from '@/lib/library/server';
import { artifactPath } from '@/lib/library/artifact';
import { libraryPageData } from '@/lib/library/chartData';
import { citableAddress, citedBy } from '@/lib/library/citableAddress';
import { artifactBySlug, replacementChoices } from '@/lib/library/store';
import { NOT_FOUND_METADATA, pageOpenGraph, SITE_ORIGIN } from '@/lib/site';
import { SHARE_REVISION_PARAM, shareRevisionOfQuery } from '@/lib/studio/embedHost';
import { embedPageFallback } from '@/lib/studio/embedSnippet';

export const dynamic = 'force-dynamic';

type LibraryArtifactPageProps = {
    params: Promise<{ slug: string }>;
    searchParams?: Promise<Record<string, string | string[] | undefined>>;
};

// The component the artifact draws on its own page, null when it cannot be read
// (`getLibraryComponent`), or undefined for a share drawn by its embed.
const componentOfArtifact = async (shareId: string) =>
    COMPONENT_ID.test(shareId) ? getLibraryComponent(shareId) : undefined;

export const generateMetadata = async ({ params }: LibraryArtifactPageProps): Promise<Metadata> => {
    const view = await libraryView();

    if (view === null) {
        return NOT_FOUND_METADATA;
    }

    const found = await artifactBySlug((await params).slug);

    if (found === null) {
        return NOT_FOUND_METADATA;
    }

    // A withdrawn artifact's address answers 200, since Next has no
    // page-level 410, so it asks search engines to drop it.
    if (found.status === 'withdrawn') {
        return {
            title: 'Withdrawn artifact — DFO',
            robots: { index: false, follow: false },
        };
    }

    const { artifact } = found;

    // The artifact's text can state figures of the withdrawn data, so the page
    // takes the site's own title, description and card.
    if ((await componentOfArtifact(artifact.shareId)) === 'withdrawn') {
        return { robots: { index: false, follow: false } };
    }

    // While LIBRARY_ENABLED is off, admins see each artifact under its own
    // title, unindexed. The card is ./opengraph-image.tsx.
    return {
        title: `${artifact.title} — DFO Library`,
        description: artifact.description,
        alternates: { canonical: artifactPath(artifact.slug) },
        openGraph: pageOpenGraph({
            title: artifact.title,
            description: artifact.description,
            image: null,
        }),
        ...(view === 'preview' ? { robots: { index: false, follow: false } } : {}),
    };
};

const LibraryArtifactPage = async ({ params, searchParams }: LibraryArtifactPageProps) => {
    const view = await libraryView();

    if (view === null) {
        notFound();
    }

    const found = await artifactBySlug((await params).slug);

    if (found === null) {
        notFound();
    }

    // An admin can name, or change, the artifact on show a withdrawn one's
    // address links to.
    const replacements =
        (await libraryAdmin()) !== null
            ? (await replacementChoices()).filter((choice) => choice.id !== found.artifact.id)
            : undefined;

    if (found.status === 'withdrawn') {
        return (
            <main>
                <WithdrawnArtifact
                    artifact={found.artifact}
                    replacements={replacements}
                    // The Edit dialog's Delete lands here when the replacement it
                    // named was withdrawn before the withdrawal committed.
                    replacementLost={(await searchParams)?.['replacement'] === 'withdrawn'}
                />
            </main>
        );
    }

    const componentPage = await componentOfArtifact(found.artifact.shareId);

    if (componentPage === 'withdrawn') {
        return (
            <main>
                <WithdrawnArtifact
                    edit={
                        replacements && (
                            <EditArtifact artifact={found.artifact} replacements={replacements} />
                        )
                    }
                />
            </main>
        );
    }

    // The share's citable address and stored citations, as the embed text
    // route reads them (`citedShareOf`): the artifact's page while the
    // Library is open, else the share's own.
    const cited = citedBy(found.artifact.shareId, view === 'open' ? found.artifact : null);
    // Each data card the artifact shows (`cachedCardLoad`), with its lead,
    // source line and, where its values make rows, its table, Dataset block
    // and ./data.csv address; the ids of the data cards the share shows; and
    // the text after the embed frame from the same loads. `share_revision`
    // is the share record's revision the artifact's embed found a card moved
    // on under (ArtifactEmbed), and the cards come from a record no older.
    const {
        charts: chartData,
        dataIds,
        embedText,
    } = componentPage !== undefined
        ? {
              charts: [],
              dataIds: found.artifact.cardCites.flatMap(({ card }) => (card ? [card] : [])),
              embedText: null,
          }
        : await libraryPageData(
              sharesBackendFor(await headers()),
              found.artifact,
              SITE_ORIGIN,
              cited,
              {
                  waitUntil: after,
                  seenRevision: shareRevisionOfQuery((await searchParams)?.[SHARE_REVISION_PARAM]),
              },
          );
    // The page cites itself, in preview too. The embed text cites the share
    // by its citable address (`cited`), which is this page only while the
    // Library is open.
    const citeAs = citableAddress(found.artifact.shareId, found.artifact.slug);

    return (
        <main>
            <LibraryArtifact
                artifact={found.artifact}
                chartData={chartData}
                // The page link alone when the share's read failed or ran
                // late, which the Embed panel asks the route to complete.
                embedText={
                    embedText ??
                    embedPageFallback(found.artifact.mode, new URL(cited.citeAs).pathname)
                }
                origin={SITE_ORIGIN}
                citeAs={citeAs}
                dataIds={dataIds}
                accessed={new Date()}
                replacements={replacements}
                componentPage={componentPage}
            />
        </main>
    );
};

export default LibraryArtifactPage;
