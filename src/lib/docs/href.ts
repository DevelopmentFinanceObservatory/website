/** A docs page's site URL, from its path under /docs (the home page's is ""). No
 *  imports, so client components, the server and `node --test` can all use it. */
export const docsHref = (path: string): string => (path ? `/docs/${path}` : '/docs');

/** Whether `href` is a docs page. Docs pages render per request, and a
 *  default-prefetch `<Link>` renders its target as it scrolls into view
 *  (AGENTS.md, "Traps"), so links to them set `prefetch={false}`. */
export const isDocsHref = (href: string): boolean => /^\/docs(?:[/?#]|$)/.test(href);
