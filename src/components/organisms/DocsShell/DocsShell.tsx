import { DocsLayout } from 'fumadocs-ui/layouts/docs';
import { RootProvider } from 'fumadocs-ui/provider/next';
import type { ReactNode } from 'react';

import DocsAreaTabs from './DocsAreaTabs';
import DocsLink from './DocsLink';
import { DocsHeaderButtons, DocsNoTitle } from './DocsHeaderButtons';
import { DocsSearchDialog } from './DocsSearchDialog';

import { tabbedTree } from '@/lib/docs/layout/tabs';
import type { DocsCorpus } from '@/lib/docs/source/source';

import '@/app/(site)/docs/docs.css';

/**
 * DocsShell → the Fumadocs Docs layout around a docs page: the area tabs
 * from the corpus under the site header, the sidebar with its search button
 * on the left, and the page with its outline. Each docs page renders its
 * own shell. This component imports the docs stylesheet
 * (src/app/(site)/docs/docs.css), whose preflight and base rules key to
 * `data-docs-scope`, so they match only this element and what it holds.
 */
const DocsShell = ({ corpus, children }: { corpus: DocsCorpus; children: ReactNode }) => {
    const { tree, tabs } = tabbedTree(corpus.source.getPageTree(), corpus.tabs, corpus.version);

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
