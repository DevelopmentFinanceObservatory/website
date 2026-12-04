import { docsRoute } from '@/lib/docs/llms/log';
import { apiReferenceServed } from '@/lib/docs/reference/reference';
import { heldApiReference } from '@/lib/docs/reference/served';
import { createDocsSearchHandler } from '@/lib/docs/search/handler';
import { docsCorpus } from '@/lib/docs/source/source';
import { limiterBucket, limiterKeyFor, trustedHops } from '@/lib/proxy/caller';
import { hitKey } from '@/lib/proxy/rateLimit';

// GET /api/docs/search?query=… → { query, version, results }, the docs search
// the docs search dialog reads (docs/development.md, "Docs search"). The proxy
// matcher skips /api, so no visitor cookie is issued here, and the route is
// not a platform surface, so it takes no API key and counts nothing against
// visitor allowances. Its own per-address allowance, RATE_LIMIT_DOCS_SEARCH
// calls per window (default 300, as /mcp, since one address can carry many
// readers), is a counter of its own beside the address's /api count. The API
// reference's operations are searched while DOCS_FUMADOCS is not off, from
// the reference held now, so a search never waits for dfo-apis.
export const dynamic = 'force-dynamic';

const DOCS_SEARCH_LIMIT = Number(process.env.RATE_LIMIT_DOCS_SEARCH) || 300;

// The client address, as the platform proxy reads it (clientIp in src/lib/proxy/forward).
const addressOf = limiterKeyFor(trustedHops(process.env));

export const GET = docsRoute(
    createDocsSearchHandler({
        corpus: docsCorpus,
        operations: () =>
            apiReferenceServed(process.env.DOCS_FUMADOCS)
                ? (heldApiReference()?.operations ?? [])
                : [],
        hit: (request) =>
            hitKey(
                'api',
                `docs-search:${limiterBucket(addressOf(request.headers.get('x-forwarded-for')))}`,
                DOCS_SEARCH_LIMIT,
            ),
    }),
);
