import type { Metadata } from 'next';
import { notFound, permanentRedirect } from 'next/navigation';

import Docs from '@/components/organisms/Docs/Docs';
import DocsShellPage from '@/components/organisms/DocsShell/DocsShellPage';
import { docsHref } from '@/lib/docs/href';
import { docsLayout } from '@/lib/docs/layout/current';
import { docsCorpus } from '@/lib/docs/source/source';

export const metadata: Metadata = {
    title: 'Documentation — DFO',
    alternates: { types: { 'text/markdown': '/docs.md' } },
};

// Rendered per request from the live corpus version (see [...slug]/page.tsx).
export const dynamic = 'force-dynamic';

// The corpus home (its index.md), or the page a `""` redirect names.
const DocsHome = async () => {
    const corpus = await docsCorpus();
    const moved = corpus.redirect('');

    if (moved !== undefined) {
        permanentRedirect(docsHref(moved));
    }

    const page = corpus.source.getPage([]);

    if (!page) {
        notFound();
    }

    // The Fumadocs layout (docs/layout.tsx) holds the page in its own <main>.
    if ((await docsLayout()) === 'fumadocs') {
        return <DocsShellPage page={page} />;
    }

    return (
        <main>
            <Docs corpus={corpus} page={page} />
        </main>
    );
};

export default DocsHome;
