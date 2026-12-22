import path from 'node:path';

/**
 * The site URL of a link written in the corpus file `file` (a path relative to
 * the corpus root, such as `tools/oda-reader/index.md`). A relative link to a
 * page's `.md` file becomes that page's `/docs` URL, anchor kept; a relative
 * link to any other corpus file becomes its URL under `/docs`. Absolute paths,
 * URLs, in-page anchors and links that leave the corpus stay as written.
 *
 * Browsers resolve a relative link against the page URL, and an index page's
 * URL has no trailing slash, so the links have to be absolute on the site.
 */
export const corpusHref = (file: string, href: string): string => {
    if (!href || href.startsWith('#') || href.startsWith('/') || /^[a-z][a-z\d+.-]*:/i.test(href)) {
        return href;
    }

    const split = href.search(/[?#]/);
    const target = split === -1 ? href : href.slice(0, split);
    const suffix = split === -1 ? '' : href.slice(split);
    const resolved = path.posix.normalize(path.posix.join(path.posix.dirname(file), target));

    if (resolved.startsWith('..')) {
        return href;
    }

    if (!resolved.endsWith('.md')) {
        return `/docs/${resolved}${suffix}`;
    }

    const page = resolved.slice(0, -'.md'.length).replace(/(?:^|\/)index$/, '');

    return `${page ? `/docs/${page}` : '/docs'}${suffix}`;
};
