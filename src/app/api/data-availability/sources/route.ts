import { loadSources } from '@/lib/sources/graph';
import { publisherOptions } from '@/lib/sources/search';

// 503 on a failed read, so the drawer can tell it from an empty list and reads again.
export const GET = async () => {
    try {
        return Response.json({ sources: publisherOptions(await loadSources(), '') });
    } catch (error) {
        console.warn('data availability: the sources read failed', error);

        return Response.json({ error: 'the source catalogue is unavailable' }, { status: 503 });
    }
};
