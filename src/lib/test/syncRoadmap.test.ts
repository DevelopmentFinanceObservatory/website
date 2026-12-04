/**
 * scripts/sync-roadmap.mjs against a `corpus` branch in a temporary git
 * repository.
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { pathToFileURL } from 'node:url';

import { syncRoadmap } from '../../../scripts/sync-roadmap.mjs';

/** A scratch directory holding a `corpus` repository with `files` committed,
 *  and the directory a sync writes to. */
const scratch = (t: TestContext, files: Record<string, string>) => {
    const root = mkdtempSync(path.join(tmpdir(), 'dfo-roadmap-sync-test-'));
    const repo = path.join(root, 'repo');
    const git = (...args: string[]) => execFileSync('git', args, { cwd: repo, stdio: 'pipe' });

    t.after(() => rmSync(root, { recursive: true, force: true }));

    for (const [file, content] of Object.entries(files)) {
        mkdirSync(path.dirname(path.join(repo, file)), { recursive: true });
        writeFileSync(path.join(repo, file), content);
    }

    git('init', '-q', '-b', 'corpus');
    git('add', '.');
    git(
        ...['-c', 'user.name=test', '-c', 'user.email=test@example.org'],
        ...['-c', 'commit.gpgsign=false', 'commit', '-q', '-m', 'corpus'],
    );

    return { repo: pathToFileURL(repo).href, out: path.join(root, 'content/roadmap') };
};

test('the index and each track it names are copied, and a stale file goes', (t) => {
    const track = JSON.stringify({ track: 'data', categories: [], entries: [] });
    const dirs = scratch(t, {
        'roadmap.json': JSON.stringify({ tracks: [{ id: 'data', file: 'roadmap/data.json' }] }),
        'roadmap/data.json': track,
        'roadmap/unlisted.json': '{}',
        'index.md': '# Docs\n',
    });
    const stale = path.join(dirs.out, 'roadmap/removed.json');

    mkdirSync(path.dirname(stale), { recursive: true });
    writeFileSync(stale, '{}');

    syncRoadmap(dirs);

    assert.equal(readFileSync(path.join(dirs.out, 'roadmap/data.json'), 'utf8'), `${track}\n`);
    assert.equal(existsSync(path.join(dirs.out, 'roadmap/unlisted.json')), false);
    assert.equal(existsSync(path.join(dirs.out, 'index.md')), false);
    assert.equal(existsSync(stale), false);
    assert.match(
        JSON.parse(readFileSync(path.join(dirs.out, 'pin.json'), 'utf8')).sha,
        /^[0-9a-f]{40}$/,
    );
});

test('a track file outside roadmap/ fails the sync and leaves the copy as it was', (t) => {
    const dirs = scratch(t, {
        'roadmap.json': JSON.stringify({
            tracks: [{ id: 'x', file: 'roadmap/../../escape.json' }],
        }),
    });
    const kept = path.join(dirs.out, 'pin.json');

    mkdirSync(dirs.out, { recursive: true });
    writeFileSync(kept, '{}');

    assert.throws(() => syncRoadmap(dirs), /roadmap\/\.\.\/\.\.\/escape\.json/);
    assert.equal(readFileSync(kept, 'utf8'), '{}');
});
