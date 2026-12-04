/**
 * Content negotiation for docs pages: whether an `Accept` header asks for the
 * Markdown twin of a page over its HTML.
 */

type MediaRange = { type: string; q: number; index: number };

const parseAccept = (header: string): MediaRange[] =>
    header.split(',').flatMap((part, index) => {
        const [type = '', ...params] = part.split(';').map((s) => s.trim());
        if (!type) {
            return [];
        }

        const qParam = params.find((p) => /^q\s*=/i.test(p));
        const q = qParam ? Number(qParam.split('=')[1]) : 1;

        return [{ type: type.toLowerCase(), q: Number.isFinite(q) ? q : 0, index }];
    });

/**
 * True when the header names `text/markdown` with a q above 0 and ranks it
 * above `text/html`. HTML takes the q of its exact entry, else `text/*`, else
 * a wildcard, so `*\/*` alone never selects Markdown. On equal q, Markdown
 * wins only when it is listed before `text/html`.
 */
export const prefersMarkdown = (header: string | null): boolean => {
    if (!header) {
        return false;
    }

    const ranges = parseAccept(header);
    const markdown = ranges.find((r) => r.type === 'text/markdown');

    if (!markdown || markdown.q <= 0) {
        return false;
    }

    const html = ranges.find((r) => r.type === 'text/html');
    const htmlQ =
        html?.q ??
        ranges.find((r) => r.type === 'text/*')?.q ??
        ranges.find((r) => r.type === '*/*')?.q ??
        0;

    if (markdown.q !== htmlQ) {
        return markdown.q > htmlQ;
    }

    return !html || markdown.index < html.index;
};

/**
 * The site's own routes under /docs, outside the docs corpus: each is a
 * directory under src/app/(site)/docs, outside `[...slug]`, that holds a
 * page or route. A directory that holds neither, such as `tech-blog`, only
 * groups the routes in it, so the corpus pages at its path keep their twins.
 * These routes have no twin, so they answer as they are whatever the
 * `Accept`. The proxy cannot read the app's route table, so the list is kept
 * by hand and markdownAccept.test.ts checks it against that directory.
 */
export const APP_DOCS_ROUTES = [
    '/docs/changelog/rss.xml',
    '/docs/llms-full.txt',
    '/docs/llms.txt',
    '/docs/status',
    '/docs/tech-blog/rss.xml',
];

const isAppDocsRoute = (pathname: string) =>
    APP_DOCS_ROUTES.some((route) => pathname === route || pathname.startsWith(`${route}/`));

/** The twin's path for a docs page path, or null for any other path. */
export const markdownTwinPath = (pathname: string): string | null => {
    if (pathname === '/docs') {
        return '/docs.md';
    }

    if (!pathname.startsWith('/docs/') || pathname.endsWith('/') || isAppDocsRoute(pathname)) {
        return null;
    }

    const last = pathname.slice(pathname.lastIndexOf('/') + 1);

    return last.includes('.') ? null : `${pathname}.md`;
};

export const isDocsPath = (pathname: string) =>
    pathname === '/docs' || pathname.startsWith('/docs/');
