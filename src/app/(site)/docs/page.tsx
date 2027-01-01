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

export const dynamic = 'force-dynamic';

// The home, or the page a `""` redirect names. Without a `home` block it draws as any page.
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
