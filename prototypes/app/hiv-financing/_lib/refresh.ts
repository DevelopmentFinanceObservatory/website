// What the page reads again in the browser when DFO has stored newer data than the build read
// (lib/storedCheck.ts): every source the build read from refs.json, derived as the build
// derives them. refs.json loads only here, when a spec changed.
import type { HivFigures, HivKey } from './figures.ts';

import type { RefreshPlan } from '#lib/storedCheck.ts';

/** The page's sources and derivation, as the build reads them. */
export const loadRefresh = async (): Promise<RefreshPlan<HivKey, HivFigures>> => {
    const [{ default: refs }, { hivFromRows, hivSources }] = await Promise.all([
        import('../_data/refs.json', { with: { type: 'json' } }),
        import('./figures.ts'),
    ]);

    return {
        sources: hivSources(refs.data),
        derive: (rows, reads) => hivFromRows(refs.data, rows, reads),
    };
};
