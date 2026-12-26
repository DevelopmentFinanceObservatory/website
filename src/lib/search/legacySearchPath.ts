const SITE_PATH = '/api/legacy-search';

export const legacySearchHref = (path: string, upstream = ''): string =>
    upstream || !path.startsWith('/api/')
        ? `${upstream}${path}`
        : `${SITE_PATH}${path.slice('/api'.length)}`;

const READ =
    /^datasets\/(?:operations\/op_[a-f0-9]+|spec_[a-z0-9]+\/(?:options|cv_[a-z0-9]+(?:\/(?:observations|files\/(?:sha256:[a-f0-9]+|[a-f0-9]{64})))?))$/;
const WRITE = /^(?:search\/resolve|graph\/nodes)$/;
const ROLLBACK_WRITE = /^(?:search\/options|datasets(?:\/spec_[a-z0-9]+\/(?:options|members))?)$/;

/** The operations needed by old links, plus the old search editor during rollback. */
export const legacySearchTarget = (
    segments: readonly string[],
    method: string,
    rollback: boolean,
): string | null => {
    if (segments.some((segment) => segment.includes('/'))) return null;

    const path = segments.join('/');
    const allowed =
        method === 'POST'
            ? WRITE.test(path) || (rollback && ROLLBACK_WRITE.test(path))
            : (method === 'GET' || method === 'HEAD') &&
              (READ.test(path) || (rollback && path === 'search/catalogue'));

    return allowed ? `/api/${path}` : null;
};
