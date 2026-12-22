import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import EditArtifact from '@/components/organisms/Library/EditArtifact';
import LibraryArtifact from '@/components/organisms/Library/LibraryArtifact';
import WithdrawnArtifact from '@/components/organisms/Library/WithdrawnArtifact';
import { libraryAdmin, libraryView } from '@/lib/library/server';
import { artifactPath, type LibraryArtifact as LibraryArtifactRow } from '@/lib/library/artifact';
import { citableAddress, citedBy } from '@/lib/library/citableAddress';
import { artifactBySlug, replacementChoices } from '@/lib/library/store';
import { artifactData } from '@/lib/library/withdrawnData';
import { NOT_FOUND_METADATA, pageOpenGraph, SITE_ORIGIN } from '@/lib/site';
import { SHARE_REVISION_PARAM, shareRevisionOfQuery } from '@/lib/studio/embedHost';
import { embedPageFallback } from '@/lib/studio/embedSnippet';

export const dynamic = 'force-dynamic';

type LibraryArtifactPageProps = {
    params: Promise<{ slug: string }>;
    searchParams?: Promise<Record<string, string | string[] | undefined>>;
};

// What the artifact's page draws (`artifactData`). `share_revision` is the
// share record's revision the artifact's embed found a card moved on under
// (ArtifactEmbed), and the cards come from a record no older.
const dataOf = async (
    artifact: LibraryArtifactRow,
    view: 'open' | 'preview',
    searchParams: LibraryArtifactPageProps['searchParams'],
) =>
    artifactData(
        artifact,
        view === 'open',
        shareRevisionOfQuery((await searchParams)?.[SHARE_REVISION_PARAM]),
    );

export const generateMetadata = async ({
    params,
    searchParams,
}: LibraryArtifactPageProps): Promise<Metadata> => {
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
    if ((await dataOf(artifact, view, searchParams)).withdrawn) {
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

    const { withdrawn, component, charts, drawn, embedText } = await dataOf(
        found.artifact,
        view,
        searchParams,
    );

    if (withdrawn) {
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

    // The share's citable address, as the embed text route gives it
    // (`citedShareOf`): the artifact's page while the Library is open, else
    // the share's own.
    const { citeAs: shareCiteAs } = citedBy(
        found.artifact.shareId,
        view === 'open' ? found.artifact : null,
    );
    // The page cites itself, in preview too. The embed text cites the share
    // by its citable address (`shareCiteAs`), which is this page only while the
    // Library is open.
    const citeAs = citableAddress(found.artifact.shareId, found.artifact.slug);

    return (
        <main>
            <LibraryArtifact
                artifact={found.artifact}
                chartData={charts}
                // The page link alone when the share's read failed or ran
                // late, which the Embed panel asks the route to complete.
                embedText={
                    embedText ??
                    embedPageFallback(found.artifact.mode, new URL(shareCiteAs).pathname)
                }
                origin={SITE_ORIGIN}
                citeAs={citeAs}
                drawn={drawn}
                accessed={new Date()}
                replacements={replacements}
                componentPage={component}
            />
        </main>
    );
};

export default LibraryArtifactPage;
