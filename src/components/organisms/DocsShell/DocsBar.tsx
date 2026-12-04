'use client';

import { useTreePath } from 'fumadocs-ui/contexts/tree';
import { useDocsLayout } from 'fumadocs-ui/layouts/docs';

import Icon from '@/components/atoms/Icon/Icon';

const CRUMB_SEPARATOR = ' › ';

/** Where the current page sits, as the bar names it: "Docs", the area tab
 *  (the root folder tabbedTree makes of it), and the first folder under the
 *  tab named other than the tab, which skips the tab's landing folder. */
const useCrumbs = (): string[] => {
    const [tab, ...below] = useTreePath();
    const crumbs = ['Docs'];

    if (tab?.type !== 'folder' || typeof tab.name !== 'string') {
        return crumbs;
    }

    const section = below.find(
        (node) => node.type === 'folder' && typeof node.name === 'string' && node.name !== tab.name,
    );

    crumbs.push(tab.name);

    if (typeof section?.name === 'string') {
        crumbs.push(section.name);
    }

    return crumbs;
};

/**
 * Fumadocs' header slot: below 768 px, one button under the site header
 * that names where the reader is (Docs › tab › section) and opens the docs
 * contents drawer. The bar takes the layout's header row, whose height
 * docs.css sets, so the page and the drawer start under it. From 768 px the
 * tab row and the sidebar say the same, and the bar is gone.
 */
export const DocsBar = () => {
    const { slots } = useDocsLayout();
    const { open, setOpen } = slots.sidebar.useSidebar();
    const crumbs = useCrumbs();
    const [docs, ...trail] = crumbs;

    return (
        <button
            type="button"
            id="docs-bar"
            aria-label={`Docs contents: ${crumbs.join(CRUMB_SEPARATOR)}`}
            aria-expanded={open}
            aria-controls="nd-sidebar-mobile"
            onClick={() => setOpen(!open)}
            className="sticky top-(--fd-docs-row-1) z-30 flex h-(--fd-header-height) w-full min-w-0 cursor-pointer items-center gap-2 border-0 border-b border-(--color-net-mid) bg-fd-background px-4 text-start text-sm text-fd-muted-foreground [grid-area:header] md:hidden"
        >
            <span data-docs-icon aria-hidden="true" className="shrink-0 text-fd-foreground">
                <Icon name="list" />
            </span>
            <span aria-hidden="true" className="flex min-w-0 flex-1 items-center">
                <span className="shrink-0">{docs}</span>
                {trail.map((crumb, index) => (
                    <span
                        key={crumb}
                        className={`flex min-w-0 items-center ${
                            index === trail.length - 1
                                ? 'shrink font-medium text-fd-foreground'
                                : 'shrink-[4]'
                        }`}
                    >
                        <span className="shrink-0 px-1.5">›</span>
                        <span className="truncate">{crumb}</span>
                    </span>
                ))}
            </span>
            <span
                data-docs-icon
                aria-hidden="true"
                className={`shrink-0 transition-transform motion-reduce:transition-none ${open ? 'rotate-180' : ''}`}
            >
                <Icon name="chevron-down" />
            </span>
        </button>
    );
};

/** An empty Fumadocs slot. The sidebar title stays empty because the site
 *  header says Docs and the area tab says which part; the small search
 *  button stays empty because only Fumadocs' own header, which DocsBar
 *  replaces, renders it, and the drawer holds the search box. */
export const DocsNothing = () => null;
