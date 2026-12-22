'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

import Icon, { icons } from '@/components/atoms/Icon/Icon';
import { DOCS_HOME_URL, docsPathOf, tabIndexOf, type DocsTabLink } from '@/lib/docs/layout/tabs';

const isIconName = (name: string | undefined): name is keyof typeof icons =>
    name !== undefined && Object.hasOwn(icons, name);

/**
 * The docs area tabs from the corpus (tabbedTree): a row under the site
 * header from 768 px, and a list heading the contents drawer below it. The
 * tab the current page belongs to is marked; the docs home belongs to the
 * first tab, which links to it, unless that tab is hidden.
 */
const DocsAreaTabs = ({ tabs, variant }: { tabs: DocsTabLink[]; variant: 'row' | 'drawer' }) => {
    const pathname = usePathname();
    const pagePath = docsPathOf(pathname);
    // The home marks the tab that links to it, which is hidden when the
    // corpus's first tab names no paths.
    const active =
        pagePath === null
            ? -1
            : pagePath === ''
              ? tabs.findIndex((tab) => tab.url === DOCS_HOME_URL)
              : tabIndexOf(pagePath, tabs);
    const row = variant === 'row';

    if (tabs.length === 0) {
        return null;
    }

    return (
        <nav
            aria-label="Docs areas"
            className={
                row
                    ? "sticky top-(--docs-header-offset) z-[35] h-(--docs-tabs-height) border-b bg-fd-background before:absolute before:inset-x-0 before:bottom-full before:h-(--docs-header-offset) before:bg-fd-background before:content-[''] max-md:hidden"
                    : 'mb-2 border-b pb-3 md:hidden'
            }
        >
            <ul
                className={
                    row
                        ? 'mx-auto flex h-full max-w-[var(--fd-layout-width,calc(97*var(--docs-rem)))] gap-8 px-4'
                        : 'flex flex-col gap-px'
                }
            >
                {tabs.map((tab, index) => (
                    <li key={tab.url}>
                        <Link
                            href={tab.url}
                            prefetch={false}
                            aria-current={index === active ? 'page' : undefined}
                            className={
                                row
                                    ? 'relative -mb-px inline-flex h-full items-center gap-2 border-b-2 border-transparent text-sm font-medium whitespace-nowrap text-fd-muted-foreground transition-colors hover:text-fd-foreground aria-[current=page]:border-(--color-gray-1600) aria-[current=page]:text-fd-foreground'
                                    : 'flex h-10 w-full items-center gap-2 rounded-md px-2.5 text-sm font-medium text-fd-muted-foreground transition-colors hover:text-fd-foreground aria-[current=page]:bg-fd-accent aria-[current=page]:text-fd-foreground'
                            }
                        >
                            {isIconName(tab.icon) && (
                                <span data-docs-icon aria-hidden="true">
                                    <Icon name={tab.icon} />
                                </span>
                            )}
                            {tab.title}
                        </Link>
                    </li>
                ))}
            </ul>
        </nav>
    );
};

export default DocsAreaTabs;
