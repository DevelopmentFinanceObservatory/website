import { loadSearchCatalogue } from '@/lib/search/catalogueLoader';

// 503 on a failed read, so the drawer can tell it from an empty answer and reads again.
export const GET = async () => {
    const catalogue = await loadSearchCatalogue();

    return catalogue
        ? Response.json(catalogue)
        : Response.json({ error: 'the search catalogue is unavailable' }, { status: 503 });
};
