import Link from 'next/link';
import type { ComponentProps } from 'react';

import { siteHref } from '@/lib/site';

// Prefetch is off: Next renders a force-dynamic page in full when its link scrolls into view, so a
// list of sources would read the graph once per visible link.

const SOURCE_PAGE_PREFIX = '/data/sources/';

/** So that a link rendered elsewhere can turn its prefetch off too. A query is allowed. */
export const isSourcePageHref = (href: string): boolean => href.startsWith(SOURCE_PAGE_PREFIX);

type SourceLinkProps = Omit<ComponentProps<typeof Link>, 'href' | 'prefetch'> & {
    /** the source's dcid, slashes and all */
    dcid: string;
};

/** The route is a catch-all, so the dcid goes in unescaped. */
const SourceLink = ({ dcid, ...props }: SourceLinkProps) => (
    <Link href={siteHref(`${SOURCE_PAGE_PREFIX}${dcid}`)} prefetch={false} {...props} />
);

export default SourceLink;
