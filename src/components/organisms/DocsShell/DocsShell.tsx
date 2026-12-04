import { DocsLayout } from 'fumadocs-ui/layouts/docs';
import { RootProvider } from 'fumadocs-ui/provider/next';
import type { ReactNode } from 'react';

import DocsAreaTabs from './DocsAreaTabs';
import { DocsBar, DocsNothing } from './DocsBar';
import DocsLink from './DocsLink';
import { DocsSearchBox } from './DocsSearchBox';

import type { DocsNavTree } from '@/lib/docs/layout/navTree';

import '@/app/(site)/docs/docs.css';

/**
 * DocsShell → the Fumadocs Docs layout around a docs page: the area tabs
 * from the corpus under the site header, the sidebar with its search box on
 * the left, and the page with its outline, from `nav` (docsNavTree). Below
 * 768 px a bar under the site header (DocsBar) opens the sidebar as a drawer,
 * which starts with the search box and the area tabs. The
 * Reference tab's sidebar holds the API reference's group
 * (src/lib/docs/reference) when a reference is held; each caller passes the
 * held one and never waits for dfo-apis (heldApiReference). Each docs page
 * renders its own shell. This
 * component imports the docs stylesheet (src/app/(site)/docs/docs.css),
 * whose preflight and base rules key to `data-docs-scope`, so they match
 * only this element and what it holds.
 */
const DocsShell = ({ nav, children }: { nav: DocsNavTree; children: ReactNode }) => {
    const { tree, tabs } = nav;

    return (
        <div data-docs-scope>
            <RootProvider
                theme={{ enabled: false }}
                search={{ enabled: false }}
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
                        // Fumadocs' Sidebar renders the banner inside a children list, so React needs a key.
                        // The drawer has no search slot of its own, so the banner carries the box there.
                        banner: (
                            <div key="drawer-head" className="flex flex-col gap-3 md:hidden">
                                <DocsSearchBox />
                                <DocsAreaTabs tabs={tabs} variant="drawer" />
                            </div>
                        ),
                    }}
                    slots={{
                        header: DocsBar,
                        navTitle: DocsNothing,
                        searchTrigger: { full: DocsSearchBox, sm: DocsNothing },
                    }}
                >
                    {children}
                </DocsLayout>
            </RootProvider>
        </div>
    );
};

export default DocsShell;
