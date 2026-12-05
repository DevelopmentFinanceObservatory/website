import 'server-only';

import { docsCorpus } from '../docs/source/source.ts';

import type { RoadmapData } from './corpusRoadmap.ts';
import { createServedRoadmap, type HeldRoadmap } from './served.ts';

// Next bundles the Roadmap page and the votes route apart, each with its own
// copy of this module, so the roadmap last served lives on globalThis.
const HELD = Symbol.for('dfo.roadmap.held');
const state = ((globalThis as { [HELD]?: HeldRoadmap })[HELD] ??= {});

/** The roadmap of the docs corpus version the site serves (served.ts). Rejects
 *  while no corpus loads, and with a RoadmapUnavailableError while the served
 *  version has no roadmap and none was served before it. */
export const servedRoadmap: () => Promise<RoadmapData> = createServedRoadmap({
    corpus: docsCorpus,
    state,
});
