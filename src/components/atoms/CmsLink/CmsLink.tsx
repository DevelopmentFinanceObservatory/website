import Link from 'next/link';
import type { ComponentPropsWithRef } from 'react';

import { siteHref } from '@/lib/site';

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
            // An editor can link any path, and many render on every request
            // (/data, /data/sources, /studio and the docs pages). A prefetch
            // renders such a page for each visitor who scrolls its link into
            // view (AGENTS.md, "Traps"), so the router fetches on the click.
            <Link href={siteHref(href)} prefetch={false} {...rest}>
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
