import type { Metadata } from 'next';
import { notFound, permanentRedirect } from 'next/navigation';

import Docs from '@/components/organisms/Docs/Docs';
import DocsHome from '@/components/organisms/DocsShell/DocsHome';
import DocsShell from '@/components/organisms/DocsShell/DocsShell';
import DocsShellPage from '@/components/organisms/DocsShell/DocsShellPage';
import { docsHref } from '@/lib/docs/href';
import { logDocsHomeMissing, resolveDocsHome } from '@/lib/docs/layout/home';
import { docsNavTree } from '@/lib/docs/layout/navTree';
import { docsLayout } from '@/lib/docs/layout/current';
import { heldApiReference } from '@/lib/docs/reference/served';
import { latestEssay } from '@/lib/docs/source/essays';
import { docsCorpus } from '@/lib/docs/source/source';

export const metadata: Metadata = {
    title: 'Documentation — DFO',
    alternates: { types: { 'text/markdown': '/docs.md' } },
};

// Rendered per request from the live corpus version (see [...slug]/page.tsx).
export const dynamic = 'force-dynamic';

// The corpus home (its index.md), or the page a `""` redirect names. The
// Fumadocs layout draws its own home (DocsHome) from the corpus home's
// opening and its `home` block, and draws a corpus home without the block as
// an ordinary page.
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

    // The page picks its whole shell: Next keeps a shared layout across client
    // navigations, so a layout that chose apart from the page could pair a
    // classic shell with a Fumadocs page after a DOCS_FUMADOCS or cookie
    // change. Fumadocs holds the page in its own <main>.
    if ((await docsLayout()) === 'fumadocs') {
        const home = resolveDocsHome(corpus);

        if (home) {
            logDocsHomeMissing(corpus.version, home.missing);
        }

        return (
            <DocsShell nav={docsNavTree(corpus, heldApiReference()?.folder)}>
                {home ? (
                    <DocsHome home={home} page={page} essay={latestEssay(corpus)} />
                ) : (
                    <DocsShellPage page={page} />
                )}
            </DocsShell>
        );
    }

    return (
        <main>
            <Docs corpus={corpus} page={page} />
        </main>
    );
};

export default DocsIndexPage;
