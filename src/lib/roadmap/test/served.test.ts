/**
 * The served roadmap (served.ts): the roadmap of the served corpus version
 * alone, and the `roadmap_missing` line while that version has none.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import type { RoadmapData } from '../corpusRoadmap.ts';
import { createServedRoadmap, MISSING_LOG_INTERVAL_MS, type RoadmapCorpus } from '../served.ts';

const ROADMAP: RoadmapData = {
    tracks: [{ id: 'data', label: 'Data', categories: [], entries: [] }],
};

const setup = () => {
    const clock = { now: 1_000_000 };
    const lines: Record<string, unknown>[] = [];
    let corpus: RoadmapCorpus = { version: 'v1', roadmap: null };
    const served = createServedRoadmap({
        corpus: async () => corpus,
        now: () => clock.now,
        log: (line) => lines.push(line),
    });

    return {
        served,
        clock,
        lines,
        serve: (next: RoadmapCorpus) => {
            corpus = next;
        },
    };
};

test('a restore to a version without a roadmap drops the one served before, logging once a minute', async () => {
    const { served, serve, clock, lines } = setup();

    serve({ version: 'v1', roadmap: ROADMAP });
    assert.equal(await served(), ROADMAP);
    assert.deepEqual(lines, []);

    serve({ version: 'v0', roadmap: null });
    assert.equal(await served(), null);
    assert.equal(await served(), null);
    clock.now += MISSING_LOG_INTERVAL_MS;
    assert.equal(await served(), null);

    assert.deepEqual(lines, [
        { severity: 'ERROR', message: 'roadmap_missing', version: 'v0' },
        { severity: 'ERROR', message: 'roadmap_missing', version: 'v0' },
    ]);
});
