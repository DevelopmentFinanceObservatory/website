import { DocsLayout } from 'fumadocs-ui/layouts/docs';
import { RootProvider } from 'fumadocs-ui/provider/next';
import type { ReactNode } from 'react';

import DocsAreaTabs from './DocsAreaTabs';
import DocsLink from './DocsLink';
import { DocsHeaderButtons, DocsNoTitle } from './DocsHeaderButtons';
import { DocsSearchDialog } from './DocsSearchDialog';

import { tabbedTree } from '@/lib/docs/layout/tabs';
import { withApiReference } from '@/lib/docs/reference/reference';
import { heldApiReference } from '@/lib/docs/reference/served';
import type { DocsCorpus } from '@/lib/docs/source/source';

import '@/app/(site)/docs/docs.css';

/**
 * DocsShell → the Fumadocs Docs layout around a docs page: the area tabs
 * from the corpus under the site header, the sidebar with its search button
 * on the left, and the page with its outline. The Reference tab's sidebar
 * holds the API reference's group (src/lib/docs/reference) when a reference
 * is held; the shell takes the held one and never waits for dfo-apis
 * (heldApiReference). Each docs page renders its own shell. This
 * component imports the docs stylesheet (src/app/(site)/docs/docs.css),
 * whose preflight and base rules key to `data-docs-scope`, so they match
 * only this element and what it holds.
 */
const DocsShell = ({ corpus, children }: { corpus: DocsCorpus; children: ReactNode }) => {
    const { tree, tabs } = tabbedTree(
        withApiReference(corpus.source.getPageTree(), heldApiReference()?.folder),
        corpus.tabs,
        corpus.version,
    );

    return (
        <div data-docs-scope>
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
        </div>
    );
};

export default DocsShell;
