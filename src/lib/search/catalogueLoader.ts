/**
 * The search catalogue, read on the server and cached for the 300 s of the endpoint's max-age.
 * Server-only, without a `server-only` import so `node --test` can load it.
 *
 * A failed read returns null, and the page renders without counts or examples. The cache keeps no
 * failed read, so this module remembers a failure itself for FAILURE_TTL_MS: while the endpoint is
 * down, the API sees one read a minute per server instance rather than one per render.
 */

import { unstable_cache } from 'next/cache.js';

import { apisCall } from '../apis/call.ts';
import { apisFirstPartyFetch } from '../apisAuth.ts';
import { searchApiBase } from '../searchApi.ts';

import { parseCatalogue, type SearchCatalogue } from './catalogue.ts';

const REVALIDATE_SECONDS = 300;

// The endpoint is a lookup. A slower answer holds up the page render.
const READ_TIMEOUT_MS = 3000;

const FAILURE_TTL_MS = 60_000;

const CATALOGUE_PATH = '/internal/search/catalogue';

let failedAt: number | null = null;

/**
 * Only a 200 body is stored, since a throw leaves the cache untouched. The cache sits around the
 * call because Next's fetch cache keys on the request headers, and the apis token (apisAuth.ts)
 * changes at every refresh.
 */
const cachedCatalogueRead = unstable_cache(
    async (): Promise<unknown> => {
        const res = await apisCall(apisFirstPartyFetch, `${searchApiBase()}${CATALOGUE_PATH}`, {
            cache: 'no-store',
            signal: AbortSignal.timeout(READ_TIMEOUT_MS),
        });

        if (res.status !== 200) {
            throw new Error(`the API answered HTTP ${res.status}`);
        }

        return res.json();
    },
    ['search-catalogue-read'],
    { revalidate: REVALIDATE_SECONDS },
);

const readCatalogue = async (): Promise<SearchCatalogue | null> => {
    try {
        const catalogue = parseCatalogue(await cachedCatalogueRead());

        if (!catalogue) {
            console.warn('search catalogue: the API answered with a body that is not a catalogue');
        }

        return catalogue;
    } catch (error) {
        console.warn('search catalogue: the read failed', error);

        return null;
    }
};

export const loadSearchCatalogue = async (): Promise<SearchCatalogue | null> => {
    if (failedAt !== null && Date.now() - failedAt < FAILURE_TTL_MS) {
        return null;
    }

    const catalogue = await readCatalogue();

    failedAt = catalogue ? null : Date.now();

    return catalogue;
};
