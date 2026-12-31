import { apisCall, globalFetch } from '../apis/call.ts';
import { parsePlaceCatalogue, type PlaceCatalogue } from './catalogue.ts';

/** The place's counts and examples. A read that fails leaves the answer without local counts. */
export const fetchPlaceCatalogue = async (
    place: string,
    signal?: AbortSignal,
): Promise<PlaceCatalogue | null> => {
    const url = `/api/search-catalogue?${new URLSearchParams({ place })}`;

    try {
        const response = await apisCall(globalFetch, url, { signal });

        return response.ok ? parsePlaceCatalogue(await response.json()) : null;
    } catch {
        return null;
    }
};
