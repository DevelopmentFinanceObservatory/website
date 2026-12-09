import type { Metadata } from 'next';
import { notFound, permanentRedirect } from 'next/navigation';

import DocsHome from '@/components/organisms/DocsShell/DocsHome';
import DocsShell from '@/components/organisms/DocsShell/DocsShell';
import DocsShellPage from '@/components/organisms/DocsShell/DocsShellPage';
import JsonLd from '@/components/atoms/JsonLd/JsonLd';
import { docsHref } from '@/lib/docs/href';
import { logDocsHomeMissing, resolveDocsHome } from '@/lib/docs/layout/home';
import { docsNavTree } from '@/lib/docs/layout/navTree';
import { heldApiReference } from '@/lib/docs/reference/served';
import { docsPageMetadata, docsStructuredData } from '@/lib/docs/share';
import { latestEssay } from '@/lib/docs/source/essays';
import { docsCorpus } from '@/lib/docs/source/source';
import { requestOrigin } from '@/lib/requestOrigin';

const TITLE = 'Documentation — DFO';

// The corpus home's description and link preview, under the site's own
// title for the docs.
export const generateMetadata = async (): Promise<Metadata> => {
    const corpus = await docsCorpus();
    const page = corpus.source.getPage([]);

    if (!page) {
        return { title: TITLE };
    }

    return {
        ...docsPageMetadata(corpus, page, await requestOrigin()),
        title: TITLE,
    };
};

// Rendered per request from the live corpus version (see [...slug]/page.tsx).
export const dynamic = 'force-dynamic';

// The corpus home (its index.md), or the page a `""` redirect names. The
// docs home (DocsHome) draws from the corpus home's opening and its `home`
// block; a corpus home without the block draws as an ordinary page.
const DocsIndexPage = async () => {
    const corpus = await docsCorpus();
    const moved = corpus.redirect('');

    if (moved !== undefined) {
        permanentRedirect(docsHref(moved));
    }

    const page = corpus.source.getPage([]);

    if (!page) {
        notFound();
    }

    const home = resolveDocsHome(corpus);

    if (home) {
        logDocsHomeMissing(corpus.version, home.missing);
    }

    // Fumadocs holds the page in its own <main>.
    return (
        <>
            <JsonLd data={docsStructuredData(corpus, page)} />
            <DocsShell nav={docsNavTree(corpus, heldApiReference()?.folder)}>
                {home ? (
                    <DocsHome home={home} page={page} essay={latestEssay(corpus)} />
                ) : (
                    <DocsShellPage page={page} />
                )}
            </DocsShell>
        </>
    );
};

export default DocsIndexPage;
