import Link from 'next/link';
import type { ComponentPropsWithRef } from 'react';

import { DEFAULTS, isLibraryHref } from '@/lib/cms/content';
import { siteHref } from '@/lib/site';

// The pages the site's own navigation leads to. They are static, so the
// router may prefetch them, as it does the docs pages. Any other path is one
// an editor typed, which may be a page that reads the database or the graph
// on every render, and a prefetch would render it for each visitor who
// scrolls its link into view.
const PREFETCHED: ReadonlySet<string> = new Set(
    [
        ...DEFAULTS.nav.groups.flatMap((group) => group.links),
        ...DEFAULTS.nav.buttons,
        ...DEFAULTS.nav.legal,
    ]
        .map((entry) => entry.href)
        .filter((href) => href.startsWith('/') && !isLibraryHref(href)),
);

const prefetched = (href: string): boolean => PREFETCHED.has(href) || href.startsWith('/docs');

type CmsLinkProps = Omit<ComponentPropsWithRef<'a'>, 'href'> & { href: string };

/**
 * A link whose address comes from the CMS (`path`, `anchor`, and `link` in
 * src/lib/cms/content.ts decide what an address may be). A path of the site
 * is a router link, an anchor of the page and a mail draft are plain
 * anchors, and any other address opens in a new tab.
 */
const CmsLink = ({ href, children, ...rest }: CmsLinkProps) => {
    if (href.startsWith('/')) {
        return (
            <Link href={siteHref(href)} prefetch={prefetched(href) ? undefined : false} {...rest}>
                {children}
            </Link>
        );
    }

    return href.startsWith('#') || href.startsWith('mailto:') ? (
        <a href={href} {...rest}>
            {children}
        </a>
    ) : (
        <a href={href} target="_blank" rel="noopener noreferrer" {...rest}>
            {children}
        </a>
    );
};

export default CmsLink;
