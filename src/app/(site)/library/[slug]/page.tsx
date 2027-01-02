import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import EditArtifact from '@/components/organisms/Library/EditArtifact';
import LibraryArtifact from '@/components/organisms/Library/LibraryArtifact';
import WithdrawnArtifact from '@/components/organisms/Library/WithdrawnArtifact';
import { libraryAdmin, libraryView } from '@/lib/library/server';
import { citableAddress, citedBy } from '@/lib/library/citableAddress';
import { artifactBySlug, replacementChoices } from '@/lib/library/store';
import { artifactData, artifactMetadata } from '@/lib/library/withdrawnData';
import { NOT_FOUND_METADATA, SITE_ORIGIN } from '@/lib/site';
import { SHARE_REVISION_PARAM, shareRevisionOfQuery } from '@/lib/studio/embedHost';
import { embedPageFallback } from '@/lib/studio/embedSnippet';

export const dynamic = 'force-dynamic';

type LibraryArtifactPageProps = {
    params: Promise<{ slug: string }>;
    searchParams?: Promise<Record<string, string | string[] | undefined>>;
};

// The revision of the share's record the artifact's embed found a card moved
// on under (ArtifactEmbed). The page's cards come from a record no older.
const seenRevisionOf = async (searchParams: LibraryArtifactPageProps['searchParams']) =>
    shareRevisionOfQuery((await searchParams)?.[SHARE_REVISION_PARAM]);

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

    return artifactMetadata(found.artifact, view === 'open', await seenRevisionOf(searchParams));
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

    const { withdrawn, component, charts, drawn, ended, embedText } = await artifactData(
        found.artifact,
        view === 'open',
        await seenRevisionOf(searchParams),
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
                ended={ended}
                accessed={new Date()}
                replacements={replacements}
                componentPage={component}
            />
        </main>
    );
};

export default LibraryArtifactPage;
