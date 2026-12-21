import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import Library from '@/components/organisms/Library/Library';
import { loadPageCopy, loadSiteCopy, siteCard } from '@/lib/cms/loader';
import { libraryView } from '@/lib/library/server';
import { listArtifacts } from '@/lib/library/store';
import { NOT_FOUND_METADATA, pageOpenGraph } from '@/lib/site';

// Read per request, so a newly published artifact shows at once and
// `next build` needs no database.
export const dynamic = 'force-dynamic';

// While LIBRARY_ENABLED is off, admins see the page and search engines are
// told to leave it out; everyone else gets the 404, which carries the
// not-found page's metadata.
export const generateMetadata = async (): Promise<Metadata> => {
    const view = await libraryView();

    if (view === null) {
        return NOT_FOUND_METADATA;
    }

    const { title, description } = loadSiteCopy().library.seo;

    return {
        title,
        description,
        alternates: { canonical: '/library' },
        openGraph: pageOpenGraph({ title: 'Library', description, image: siteCard('library') }),
        ...(view === 'preview' && { robots: { index: false, follow: false } }),
    };
};

// The list reads no artifact's text section or build steps, so they stay on
// the server.
const listed = async () =>
    (await listArtifacts()).map((artifact) => ({
        ...artifact,
        contentTitle: null,
        content: null,
        steps: [],
    }));

const LibraryPage = async () => {
    if ((await libraryView()) === null) {
        notFound();
    }

    return (
        <main>
            <Library artifacts={await listed()} copy={(await loadPageCopy()).library} />
        </main>
    );
};

export default LibraryPage;
