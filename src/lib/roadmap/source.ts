import 'server-only';

import { docsCorpus } from '../docs/source/source.ts';

import type { RoadmapData } from './corpusRoadmap.ts';
import { createServedRoadmap, type MissingLog } from './served.ts';

// Next bundles the Roadmap page and the votes route apart, each with its own
// copy of this module, so the missing-roadmap log throttle lives on globalThis.
const MISSING_LOG = Symbol.for('dfo.roadmap.missingLog');
const state = ((globalThis as { [MISSING_LOG]?: MissingLog })[MISSING_LOG] ??= {});

/** The roadmap of the docs corpus version the site serves (served.ts), or null
 *  when that version has none. Rejects while no corpus loads. */
export const servedRoadmap: () => Promise<RoadmapData | null> = createServedRoadmap({
    corpus: docsCorpus,
    state,
});
