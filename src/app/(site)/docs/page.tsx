import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import Docs from '@/components/organisms/Docs/Docs';
import { docsCorpus } from '@/lib/docs/source/source';

export const metadata: Metadata = {
    title: 'Documentation — DFO',
    alternates: { types: { 'text/markdown': '/docs.md' } },
};

// The corpus home (its index.md).
const DocsHome = async () => {
    const corpus = await docsCorpus();
    const page = corpus.source.getPage([]);

    if (!page) {
        notFound();
    }

    return (
        <main>
            <Docs corpus={corpus} page={page} />
        </main>
    );
};

export default DocsHome;
