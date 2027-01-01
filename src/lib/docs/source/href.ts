import path from 'node:path';

/**
 * Browsers resolve a relative link against the page URL, and an index page's URL has no trailing
 * slash, so a relative link to a corpus file becomes its `/docs` URL. Any other link stays as
 * written.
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
