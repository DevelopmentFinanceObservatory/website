/**
 * The served roadmap (served.ts): the roadmap of the served corpus version,
 * the last one served while a version has none, and the `roadmap_missing`
 * line.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import type { RoadmapData } from '../corpusRoadmap.ts';
import {
    createServedRoadmap,
    MISSING_LOG_INTERVAL_MS,
    RoadmapUnavailableError,
    type RoadmapCorpus,
} from '../served.ts';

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

test('with no roadmap served yet, a version without one rejects and logs', async () => {
    const { served, lines } = setup();

    await assert.rejects(served(), RoadmapUnavailableError);
    assert.deepEqual(lines, [
        { severity: 'ERROR', message: 'roadmap_missing', version: 'v1', served_version: null },
    ]);
});

test('a version without a roadmap keeps the last one served, logging once a minute', async () => {
    const { served, serve, clock, lines } = setup();

    serve({ version: 'v1', roadmap: ROADMAP });
    assert.equal(await served(), ROADMAP);
    assert.deepEqual(lines, []);

    serve({ version: 'v2', roadmap: null });
    assert.equal(await served(), ROADMAP);
    assert.equal(await served(), ROADMAP);
    clock.now += MISSING_LOG_INTERVAL_MS;
    assert.equal(await served(), ROADMAP);

    assert.deepEqual(
        lines.map(({ version, served_version }) => ({ version, served_version })),
        [
            { version: 'v2', served_version: 'v1' },
            { version: 'v2', served_version: 'v1' },
        ],
    );
});
