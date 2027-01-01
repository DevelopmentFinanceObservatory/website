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

// The revision at which the embed found a card moved on. The page reads a record no older.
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

    // Answers 200, since Next has no page-level 410, so search engines are asked to drop it.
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
                    // The replacement the Edit dialog's Delete named was itself withdrawn
                    // meanwhile.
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

    // The artifact's page while the Library is open, else the share's.
    const { citeAs: shareCiteAs } = citedBy(
        found.artifact.shareId,
        view === 'open' ? found.artifact : null,
    );
    // The page cites itself, in preview too, where the embed text cites the share's address.
    const citeAs = citableAddress(found.artifact.shareId, found.artifact.slug);

    return (
        <main>
            <LibraryArtifact
                artifact={found.artifact}
                chartData={charts}
                // The page link alone when the share's read failed or ran late. The Embed panel
                // asks again.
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
