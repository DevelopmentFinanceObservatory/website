import { DocsLayout } from 'fumadocs-ui/layouts/docs';
import { RootProvider } from 'fumadocs-ui/provider/next';
import type { ReactNode } from 'react';

import DocsAreaTabs from './DocsAreaTabs';
import DocsLink from './DocsLink';
import { DocsHeaderButtons, DocsNoTitle } from './DocsHeaderButtons';
import { DocsSearchDialog } from './DocsSearchDialog';

import { tabbedTree } from '@/lib/docs/layout/tabs';
import type { DocsCorpus } from '@/lib/docs/source/source';

/**
 * DocsShell → the Fumadocs Docs layout around a docs page: the area tabs
 * from the corpus under the site header, the sidebar with its search button
 * on the left, and the page with its outline. `data-docs-scope` is what the
 * docs stylesheet (src/app/(site)/docs/docs.css) keys its preflight and
 * base rules to, so they apply only while this layout is on the page.
 */
const DocsShell = ({ corpus, children }: { corpus: DocsCorpus; children: ReactNode }) => {
    const { tree, tabs } = tabbedTree(corpus.source.getPageTree(), corpus.tabs, corpus.version);

    return (
        <main data-docs-scope>
            <RootProvider
                theme={{ enabled: false }}
                search={{ SearchDialog: DocsSearchDialog }}
                components={{ Link: DocsLink }}
            >
                <DocsAreaTabs tabs={tabs} variant="row" />
                <DocsLayout
                    tree={tree}
                    tabs={false}
                    themeSwitch={{ enabled: false }}
                    sidebar={{
                        prefetch: false,
                        collapsible: false,
                        banner: <DocsAreaTabs tabs={tabs} variant="drawer" />,
                    }}
                    slots={{ header: DocsHeaderButtons, navTitle: DocsNoTitle }}
                >
                    {children}
                </DocsLayout>
            </RootProvider>
        </main>
    );
};

export default DocsShell;
