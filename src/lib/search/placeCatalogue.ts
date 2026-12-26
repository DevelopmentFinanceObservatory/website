import { apisCall, globalFetch } from '../apis/call.ts';
import { SEARCH_BASE } from './browserBase.ts';
import { parsePlaceCatalogue, type PlaceCatalogue } from './catalogue.ts';
import { legacySearchHref } from './legacySearchPath.ts';

/** The place's counts and examples. A read that fails leaves the answer without local counts. */
export const fetchPlaceCatalogue = async (
    place: string,
    apiVersion: 1 | 2,
    signal?: AbortSignal,
): Promise<PlaceCatalogue | null> => {
    const query = new URLSearchParams({ place });
    const url =
        apiVersion === 2
            ? `${SEARCH_BASE}/v2/search/catalogue?${query}`
            : legacySearchHref(`/api/search/catalogue?${query}`, SEARCH_BASE);

    try {
        const response = await apisCall(globalFetch, url, { signal });

        return response.ok ? parsePlaceCatalogue(await response.json()) : null;
    } catch {
        return null;
    }
};
