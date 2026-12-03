// No path-alias or server-only imports, so src/proxy.ts and node --test
// import it directly.

/** The docs page layouts: the site's own Docs organism (`classic`) and the
 *  Fumadocs docs layout (`fumadocs`). */
export const DOCS_LAYOUTS = ['classic', 'fumadocs'] as const;

export type DocsLayoutName = (typeof DOCS_LAYOUTS)[number];

/** What DOCS_FUMADOCS allows: `off` shows `classic` to everyone, whatever
 *  the cookie says; `preview` shows `classic` unless the cookie picks
 *  `fumadocs`; `on` shows `fumadocs` unless the cookie picks `classic`. */
export type DocsFlag = 'off' | 'preview' | 'on';

/** The query parameter that picks a layout: `/docs?docs=fumadocs`. */
export const DOCS_LAYOUT_PARAM = 'docs';

/** The session cookie that carries the picked layout across docs pages. */
export const DOCS_LAYOUT_COOKIE = 'docs_layout';

/** The flag DOCS_FUMADOCS (`value`) sets: `on` or `preview`, else `off`. */
export const docsFlagOf = (value: string | undefined): DocsFlag => {
    const word = value?.trim().toLowerCase();

    return word === 'on' || word === 'preview' ? word : 'off';
};

const layoutOf = (value: string | undefined): DocsLayoutName | undefined =>
    DOCS_LAYOUTS.find((layout) => layout === value);

/** The layout a docs page renders under `flag` with the `docs_layout`
 *  cookie `cookie`. */
export const docsLayoutFor = (flag: DocsFlag, cookie: string | undefined): DocsLayoutName => {
    if (flag === 'off') {
        return 'classic';
    }

    return layoutOf(cookie) ?? (flag === 'on' ? 'fumadocs' : 'classic');
};

/** The `docs_layout` cookie, in the shape Next's `response.cookies.set`
 *  takes. A session cookie (no `maxAge`), scoped to the docs pages. */
export type DocsLayoutCookie = {
    name: typeof DOCS_LAYOUT_COOKIE;
    value: DocsLayoutName;
    path: '/docs';
    sameSite: 'lax';
    secure: boolean;
};

/** Where a docs request carrying the parameter goes instead, and the cookie
 *  it sets (null leaves the cookie as it is). */
export type DocsLayoutRedirect = { location: string; cookie: DocsLayoutCookie | null };

/**
 * The redirect for a request to `pathname` with query `search` (`?…` or
 * empty), or null when none is due. A docs page carrying the `docs`
 * parameter answers with the same path and every other parameter, in order,
 * so copied links stay free of it. The value `fumadocs` or `classic` sets the
 * cookie to it; any other value is dropped and leaves the cookie alone.
 * `secure` marks the cookie Secure.
 */
export const docsLayoutRedirect = (
    pathname: string,
    search: string,
    { secure }: { secure: boolean },
): DocsLayoutRedirect | null => {
    if (pathname !== '/docs' && !pathname.startsWith('/docs/')) {
        return null;
    }

    const params = new URLSearchParams(search);

    if (!params.has(DOCS_LAYOUT_PARAM)) {
        return null;
    }

    const picked = layoutOf(params.getAll(DOCS_LAYOUT_PARAM).at(-1)?.toLowerCase());

    params.delete(DOCS_LAYOUT_PARAM);

    const rest = params.toString();

    return {
        location: rest ? `${pathname}?${rest}` : pathname,
        cookie: picked
            ? { name: DOCS_LAYOUT_COOKIE, value: picked, path: '/docs', sameSite: 'lax', secure }
            : null,
    };
};
