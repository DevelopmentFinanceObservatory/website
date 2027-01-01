import 'server-only';

import { docsCorpus } from '../docs/source/source.ts';

import type { RoadmapData } from './corpusRoadmap.ts';
import { createServedRoadmap, type MissingLog } from './served.ts';

// Next bundles the page and the votes route apart, so the log throttle lives on globalThis.
const MISSING_LOG = Symbol.for('dfo.roadmap.missingLog');
const state = ((globalThis as { [MISSING_LOG]?: MissingLog })[MISSING_LOG] ??= {});

export const servedRoadmap: () => Promise<RoadmapData | null> = createServedRoadmap({
    corpus: docsCorpus,
    state,
});
