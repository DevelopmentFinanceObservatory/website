import 'server-only';

import type { NextRequest } from 'next/server';

import { notFoundProblem, requestInvalidProblem, unreachableProblem } from './problem';
import { forwardV2 } from './v2';

/** A version's file link below `/v2`: `datasets/{id}/versions/{cv}/data`. */
const isFileLink = (segments: readonly string[]): boolean =>
    segments.length === 5 &&
    segments[0] === 'datasets' &&
    segments[2] === 'versions' &&
    segments[4] === 'data';

/** The files a link names by `format`: route 11's file formats, without
 *  `json`, its page of rows. */
const FILE_FORMATS: ReadonlySet<string> = new Set(['csv', 'parquet', 'xlsx', 'bundle']);

/** A query of at most one `format`, naming a file. */
const isFileQuery = (query: URLSearchParams): boolean => {
    const keys = [...query.keys()];

    return (
        keys.length === 0 ||
        (keys.length === 1 && keys[0] === 'format' && FILE_FORMATS.has(query.get('format')!))
    );
};

/** A moved version's path on the site: `/v2/datasets/{id}/versions/{cv}`, or
 *  its `/data` below it, with at most one `format` query. */
const VERSION_PATH = /^\/v2\/datasets\/[^/?#]+\/versions\/[^/?#]+(?:\/data(?:\?format=[a-z]+)?)?$/;

/** A Location the browser may open: an absolute `https:` URL (signed
 *  storage), or a version or data path below `/v2/` on the site (a moved
 *  version) with no dot segment. A browser reads `\` in an http(s) path as
 *  `/`, so a path holding `\` or `%5c` is refused, and segments split on
 *  both. */
export const isOpenable = (location: string): boolean => {
    if (location.startsWith('/')) {
        return (
            VERSION_PATH.test(location) &&
            !/\\|%5c/i.test(location) &&
            !location
                .split('?')[0]!
                .split(/[/\\]/)
                .some((segment) => /^(?:\.|%2e){1,2}$/i.test(segment))
        );
    }

    try {
        return new URL(location).protocol === 'https:';
    } catch {
        return false;
    }
};

/**
 * `GET /api/v2-link/datasets/{id}/versions/{cv}/data[?format=]`
 * (src/app/api/v2-link): reads a version's file link (route 11) through the
 * `/v2` gateway (forwardV2), so it is checked and counted as the browser's
 * own read, and answers its redirect as 200 `{ location }`. A browser
 * reading the link itself would get an opaque redirect with no Location,
 * and opening the link after reading it would count the download twice;
 * this way it opens `location` and the file counts once. A Location that is
 * neither an `https:` URL nor a version or data path below `/v2/` answers 502 and is logged. Any
 * other answer (503 `file_pending` with its Retry-After, 404, 410) goes
 * back as the gateway gave it. A path that is not a file link answers 404,
 * and a query other than one file `format` 400.
 */
export const forwardV2Link = async (
    req: NextRequest,
    segments: readonly string[],
): Promise<Response> => {
    if (!isFileLink(segments)) {
        return notFoundProblem(req.nextUrl.pathname);
    }

    if (!isFileQuery(req.nextUrl.searchParams)) {
        return requestInvalidProblem('A file link takes one format: csv, parquet, xlsx or bundle.');
    }

    const answer = await forwardV2(req, segments);
    const location = answer.headers.get('location');

    if (answer.status < 300 || answer.status >= 400 || !location) {
        return answer;
    }

    if (!isOpenable(location)) {
        console.error('v2-link: the file link answered a Location the site will not open', {
            path: req.nextUrl.pathname,
            status: answer.status,
        });

        return unreachableProblem(
            'The file link answered an address the site cannot open.',
            {},
            answer.status,
        );
    }

    // Only the site's own page reads this answer, so dfo-apis's CORS headers
    // stay behind.
    const headers = new Headers(
        [...answer.headers].filter(([name]) => !name.startsWith('access-control-')),
    );

    headers.delete('location');
    headers.set('content-type', 'application/json');
    headers.set('cache-control', 'no-store');

    return new Response(JSON.stringify({ location }), { status: 200, headers });
};
