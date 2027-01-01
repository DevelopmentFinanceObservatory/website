import { DocsLayout } from 'fumadocs-ui/layouts/docs';
import { RootProvider } from 'fumadocs-ui/provider/next';
import type { ReactNode } from 'react';

import DocsAreaTabs from './DocsAreaTabs';
import { DocsBar, DocsNothing } from './DocsBar';
import DocsLink from './DocsLink';
import { DocsSearchBox } from './DocsSearchBox';

import type { DocsNavTree } from '@/lib/docs/layout/navTree';

import '@/app/(site)/docs/docs.css';

/** The Fumadocs Docs layout around a docs page. Below 768 px DocsBar opens the sidebar as a drawer.
 *  Each caller passes the API reference already held and never waits for dfo-apis
 *  (`heldApiReference`). The docs stylesheet imported here keys its preflight and base rules to
 *  `data-docs-scope`, so they match only this element and what it contains. */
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
                        // Fumadocs' Sidebar renders the banner inside a children list, so React
                        // needs a key. The drawer has no search slot, so the banner has the box
                        // there.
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
