/**
 * The roadmap read from a docs corpus directory (corpusRoadmap.ts), over the
 * fixture corpus, which holds the roadmap dfo-docs writes.
 */
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { readCorpusRoadmap, RoadmapRefusedError } from '../corpusRoadmap.ts';

const FIXTURE = path.join(import.meta.dirname, '../../docs/test/fixtures/corpus');

/** The fixture corpus in a temporary directory, with `edit` applied to the
 *  JSON of each roadmap file it names. */
const corpusWith = (
    t: test.TestContext,
    edits: Record<string, (json: Record<string, unknown>) => unknown>,
): string => {
    const dir = mkdtempSync(path.join(tmpdir(), 'roadmap-corpus-'));

    t.after(() => rmSync(dir, { recursive: true, force: true }));
    cpSync(FIXTURE, dir, { recursive: true });

    for (const [file, edit] of Object.entries(edits)) {
        const target = path.join(dir, file);
        const json = JSON.parse(readFileSync(target, 'utf8')) as Record<string, unknown>;

        writeFileSync(target, JSON.stringify(edit(json)));
    }

    return dir;
};

test('reads the tracks in index order with their categories and entries', () => {
    const roadmap = readCorpusRoadmap(FIXTURE);

    assert.deepEqual(
        roadmap?.tracks.map((track) => track.id),
        ['data', 'platform', 'ai-tools'],
    );

    const data = roadmap!.tracks[0]!;

    assert.equal(data.label, 'Data');
    assert.ok(data.categories.some((category) => category.id === 'aid-oda'));
    assert.ok(data.entries.some((entry) => entry.status === 'released' && entry.released_on));
});

test('a corpus without roadmap.json has no roadmap', (t) => {
    const dir = corpusWith(t, {});

    rmSync(path.join(dir, 'roadmap.json'));
    assert.equal(readCorpusRoadmap(dir), null);
});

const firstEntry = (json: Record<string, unknown>) =>
    (json.entries as Record<string, unknown>[])[0]!;

const REFUSALS: Record<string, Record<string, (json: Record<string, unknown>) => unknown>> = {
    'an index schema version the site does not read': {
        'roadmap.json': (json) => ({ ...json, schema_version: 2 }),
    },
    'a track file outside roadmap/<id>.json': {
        'roadmap.json': (json) => ({
            ...json,
            tracks: [{ id: 'data', label: 'Data', file: '../corpus.json' }],
        }),
    },
    'a track with an empty label': {
        'roadmap.json': (json) => {
            (json.tracks as Record<string, unknown>[])[0]!.label = '';

            return json;
        },
    },
    'a track document that names another track': {
        'roadmap/data.json': (json) => ({ ...json, track: 'platform' }),
    },
    'an entry status the site does not know': {
        'roadmap/data.json': (json) => {
            firstEntry(json).status = 'shipped';

            return json;
        },
    },
    'a released entry without released_on': {
        'roadmap/data.json': (json) => {
            const entry = firstEntry(json);

            assert.equal(entry.status, 'released');
            delete entry.released_on;

            return json;
        },
    },
    'a planned entry without expected': {
        'roadmap/data.json': (json) => {
            const entry = firstEntry(json);

            for (const field of ['released_on', 'version', 'provenance']) {
                delete entry[field];
            }

            entry.status = 'planned';

            return json;
        },
    },
    'an entry that names an undeclared category': {
        'roadmap/data.json': (json) => {
            firstEntry(json).categories = ['nowhere'];

            return json;
        },
    },
};

for (const [name, edits] of Object.entries(REFUSALS)) {
    test(`refuses ${name}`, (t) => {
        assert.throws(() => readCorpusRoadmap(corpusWith(t, edits)), RoadmapRefusedError);
    });
}

test('ignores a field the site does not read', (t) => {
    const dir = corpusWith(t, {
        'roadmap/data.json': (json) => {
            firstEntry(json).owner = 'data team';

            return json;
        },
    });

    assert.equal(readCorpusRoadmap(dir)?.tracks.length, 3);
});
