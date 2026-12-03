import { remarkHeading } from 'fumadocs-core/mdx-plugins/remark-heading';

/**
 * Heading ids for a rendered docs page: the remark plugin that gives the
 * search index its anchors (`@fumadocs/local-md` runs it right after
 * remark-gfm), so every anchor a search result carries exists on the page.
 * It slugs each heading with one github-slugger per page, numbering a
 * repeated heading (`added`, `added-1`) as GitHub does.
 */
export const remarkHeadingIds = () => remarkHeading({ generateToc: false });
