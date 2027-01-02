import type { SearchCompatibility } from './retiredSearchComposition.ts';

/** The production composition while editable v1 Search and its writes are available. */
export const legacySearch: SearchCompatibility = {
    loadEditor: async () =>
        (await import('../../components/organisms/DataSearch/v1/DataSearch.tsx')).default,
    loadGraphNotes: async () =>
        (await import('../../components/organisms/DataSearch/GraphInfo.tsx')).GraphInfoProvider,
    writeShare: async (...args) =>
        (await import('./v1/createSearchShare.ts')).createSearchShare(...args),
};
