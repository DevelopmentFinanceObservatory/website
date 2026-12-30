// Everything the page shows from DFO, as the build reads it before `next build`
// (lib/buildData.ts): the reads of refs.json at DFO's latest versions (lib/buildRead.ts) and the
// figures derived from them (./figures.ts), with the versions recorded for the browser's check
// (`readChecked`). A failed read or a refused derivation fails the build.
import refs from '../_data/refs.json' with { type: 'json' };

import { type HivFigures, type HivKey, hivFromRows, hivSources } from './figures.ts';

import { type BuildPage, type CheckedRead, readChecked } from '#lib/buildRead.ts';

/** The page's build-time read: its figures, when they were read, the versions read and the
 *  versions the browser checks. */
export const hivBuild: BuildPage<CheckedRead<HivKey, HivFigures>> = {
    name: 'hiv-financing',
    build: (options) =>
        readChecked(
            'hiv-financing',
            hivSources(refs.data),
            (rows, reads) => hivFromRows(refs.data, rows, reads),
            options,
        ),
};

export default hivBuild;
