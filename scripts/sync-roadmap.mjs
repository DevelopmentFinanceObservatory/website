// Copies the roadmap the Roadmap page renders from one commit of the public
// dfo-docs `corpus` branch into src/content/roadmap: `roadmap.json` (the
// tracks) and each track file it names, at the same paths, plus `pin.json`
// naming the commit. Each run empties the directory first, so it holds this
// script's output only. The copy is committed, so the build reads plain files
// and needs no credentials.
//
//   node scripts/sync-roadmap.mjs            # latest corpus commit
//   node scripts/sync-roadmap.mjs <sha>      # a specific one
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const REPO = 'https://github.com/DevelopmentFinanceObservatory/docs.git';
const ROOT = path.resolve(import.meta.dirname, '..');

const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();

// A track file is a JSON file under roadmap/, so a track cannot write
// outside the output directory.
const TRACK_FILE = /^roadmap\/[A-Za-z0-9_-]+\.json$/;

export const syncRoadmap = ({
    repo = REPO,
    ref = 'corpus',
    out = path.join(ROOT, 'src/content/roadmap'),
} = {}) => {
    const tmp = mkdtempSync(path.join(tmpdir(), 'dfo-roadmap-'));

    try {
        git(tmp, 'init', '-q');
        git(tmp, 'remote', 'add', 'origin', repo);
        git(tmp, 'fetch', '-q', '--depth', '1', 'origin', ref);

        const sha = git(tmp, 'rev-parse', 'FETCH_HEAD');
        const read = (file) => git(tmp, 'show', `FETCH_HEAD:${file}`);
        const index = JSON.parse(read('roadmap.json'));

        for (const track of index.tracks) {
            if (!TRACK_FILE.test(track.file)) {
                throw new Error(`roadmap track "${track.file}" is not a file under roadmap/`);
            }
        }

        const tracks = index.tracks.map((track) => [track.file, read(track.file)]);

        rmSync(out, { recursive: true, force: true });
        mkdirSync(path.join(out, 'roadmap'), { recursive: true });
        writeFileSync(path.join(out, 'roadmap.json'), `${JSON.stringify(index, null, 2)}\n`);

        for (const [file, content] of tracks) {
            writeFileSync(path.join(out, file), `${content}\n`);
        }

        writeFileSync(path.join(out, 'pin.json'), `${JSON.stringify({ repo, sha }, null, 2)}\n`);

        return { sha, tracks: tracks.length };
    } finally {
        rmSync(tmp, { recursive: true, force: true });
    }
};

if (import.meta.main) {
    const { sha, tracks } = syncRoadmap({ ref: process.argv[2] });

    console.log(`roadmap pinned at ${sha} (${tracks} tracks)`);
}
