'use client';

import Link from 'next/link';
import type { ComponentProps } from 'react';

/** The link every Fumadocs part of the docs layout renders (sidebar, outline,
 *  page body, prev and next). Docs pages render per request, so a link to
 *  one never prefetches it, whatever `prefetch` the caller passes. */
const DocsLink = ({ href = '#', ...props }: ComponentProps<'a'> & { prefetch?: boolean }) => (
    <Link href={href} {...props} prefetch={false} />
);

export default DocsLink;
