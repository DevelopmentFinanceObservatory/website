import { docsRoute } from '@/lib/docs/llms/log';
import { searchedApiOperations } from '@/lib/docs/reference/served';
import { createDocsSearchHandler } from '@/lib/docs/search/handler';
import { docsCorpus } from '@/lib/docs/source/source';
import { limiterBucket, limiterKeyFor, trustedHops } from '@/lib/proxy/caller';
import { hitKey } from '@/lib/proxy/rateLimit';

// The docs search dialog's search. It takes no API key and counts nothing against visitor
// allowances, but has a per-address one (RATE_LIMIT_DOCS_SEARCH), large because one address can
// stand for many readers. A search never waits for dfo-apis.
export const dynamic = 'force-dynamic';

const DOCS_SEARCH_LIMIT = Number(process.env.RATE_LIMIT_DOCS_SEARCH) || 300;

const addressOf = limiterKeyFor(trustedHops(process.env));

export const GET = docsRoute(
    createDocsSearchHandler({
        corpus: docsCorpus,
        operations: searchedApiOperations,
        hit: (request) =>
            hitKey(
                'api',
                `docs-search:${limiterBucket(addressOf(request.headers.get('x-forwarded-for')))}`,
                DOCS_SEARCH_LIMIT,
            ),
    }),
);
