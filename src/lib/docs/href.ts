/** No imports, so client components, the server and `node --test` can all use it. */
export const docsHref = (path: string): string => (path ? `/docs/${path}` : '/docs');

/** Links to docs pages set `prefetch={false}`, since a default prefetch renders its target as it
 *  scrolls into view. */
export const isDocsHref = (href: string): boolean => /^\/docs(?:[/?#]|$)/.test(href);
