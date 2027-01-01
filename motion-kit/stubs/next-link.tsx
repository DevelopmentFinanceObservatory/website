import type { AnchorHTMLAttributes } from 'react';

const LINK_PROPS = new Set(['prefetch', 'replace', 'scroll', 'shallow', 'locale']);

const Link = ({
    href,
    ...rest
}: Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'href'> & {
    href: string | { pathname?: string };
    [prop: string]: unknown;
}) => (
    <a
        href={typeof href === 'string' ? href : (href.pathname ?? '')}
        {...Object.fromEntries(Object.entries(rest).filter(([key]) => !LINK_PROPS.has(key)))}
    />
);

export default Link;
