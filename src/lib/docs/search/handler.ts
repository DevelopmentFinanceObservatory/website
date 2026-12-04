import { LIMIT_TIER_HEADER } from '../../proxy/access.ts';
import { rateLimitedProblem, requestInvalidProblem } from '../../proxy/problem.ts';
import { rateHeaders, type RateVerdict } from '../../proxy/rateHeaders.ts';
import type { ApiOperation } from '../reference/reference.ts';
import type { DocsCorpus } from '../source/source.ts';

import { searchDocs, type DocsSearchResult } from './search.ts';
import { MAX_QUERY } from './text.ts';

/**
 * GET /api/docs/search?query=<text>&limit=<n>: the docs search route's
 * handler, apart from its wiring (src/app/api/docs/search/route.ts) so
 * `node --test` can run it. Every call is counted against its caller's
 * allowance before the query is read; a call over it answers 429
 * `rate_limited` with Retry-After. `query` is required and at most
 * MAX_QUERY characters; `limit` is a whole number from 1 to MAX_LIMIT
 * (default DEFAULT_LIMIT). Either out of bounds answers 400
 * `request_invalid`.
 */

export const DEFAULT_LIMIT = 8;
export const MAX_LIMIT = 20;

export type DocsSearchResponse = {
    query: string;
    /** The corpus version the results come from. */
    version: string;
    results: DocsSearchResult[];
};

export type DocsSearchDeps = {
    corpus: () => Promise<DocsCorpus>;
    /** The API reference's operations to search beside the corpus; none when absent. */
    operations?: () => readonly ApiOperation[];
    /** Count one call from the request's caller and give the verdict. */
    hit: (request: Request) => Promise<RateVerdict>;
};

const readLimit = (raw: string | null): number | undefined => {
    if (raw === null) {
        return DEFAULT_LIMIT;
    }

    const limit = Number(raw);

    return /^\d+$/.test(raw) && limit >= 1 && limit <= MAX_LIMIT ? limit : undefined;
};

const answer = async (request: Request, deps: DocsSearchDeps): Promise<Response> => {
    const params = new URL(request.url).searchParams;
    const query = params.get('query')?.trim() ?? '';
    const limit = readLimit(params.get('limit'));

    if (!query || query.length > MAX_QUERY) {
        return requestInvalidProblem(
            `The query parameter must hold 1 to ${MAX_QUERY} characters.`,
            '/query',
        );
    }

    if (limit === undefined) {
        return requestInvalidProblem(
            `The limit parameter must be a whole number from 1 to ${MAX_LIMIT}.`,
            '/limit',
        );
    }

    const corpus = await deps.corpus();
    const body: DocsSearchResponse = {
        query,
        version: corpus.version,
        results: await searchDocs(corpus, query, limit, deps.operations?.()),
    };

    return Response.json(body, { headers: { 'Cache-Control': 'no-store' } });
};

/** The route's GET handler over `deps`. */
export const createDocsSearchHandler =
    (deps: DocsSearchDeps) =>
    async (request: Request): Promise<Response> => {
        const verdict = await deps.hit(request);
        const headers = rateHeaders(verdict);
        const response = verdict.allowed
            ? await answer(request, deps)
            : rateLimitedProblem(verdict, headers);

        for (const [name, value] of Object.entries(headers)) {
            response.headers.set(name, value);
        }

        // The request log reads the tier and removes it (src/lib/proxy/requestLog).
        response.headers.set(LIMIT_TIER_HEADER, 'address');

        return response;
    };
