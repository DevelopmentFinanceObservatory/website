import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
    cpSync,
    lstatSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    realpathSync,
    rmSync,
    symlinkSync,
    writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const gitFiles = (...args) =>
    execFileSync('git', ['ls-files', '-z', ...args], { cwd: root })
        .toString()
        .split('\0')
        .filter(Boolean);
const tracked = gitFiles('--cached');
const removed = new Set(gitFiles('--deleted'));
const paths = [...new Set([...tracked, ...gitFiles('--others', '--exclude-standard')])].filter(
    (name) => !removed.has(name),
);
const folders = readFileSync(join(root, 'v1-folders.txt'), 'utf8')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'));

assert.ok(folders.length, 'v1-folders.txt must name at least one folder');
assert.equal(new Set(folders).size, folders.length, 'v1-folders.txt contains duplicates');
for (const folder of folders) {
    assert.match(folder, /^src(?:\/[A-Za-z0-9_-]+)+$/, `Invalid v1 folder: ${folder}`);
    assert.ok(
        !folders.some((entry) => folder.startsWith(`${entry}/`)),
        `Nested v1 folder: ${folder}`,
    );
    const path = join(root, folder);
    assert.ok(
        lstatSync(path).isDirectory() && realpathSync(path) === path,
        `Invalid v1 directory: ${folder}`,
    );
    assert.ok(
        tracked.some((name) => name.startsWith(`${folder}/`)),
        `No tracked files in ${folder}`,
    );
}

const copy = mkdtempSync(join(tmpdir(), 'dfo-v1-removal-'));
const probe = (phase) =>
    execFileSync(process.execPath, ['scripts/v1-removal-probe.ts', phase], {
        cwd: copy,
        env: {
            ...process.env,
            K_SERVICE: '',
            CLOUD_RUN_JOB: '',
            SEARCH_API_BASE: 'https://apis.test',
        },
        stdio: 'inherit',
    });

try {
    for (const name of paths) {
        const target = join(copy, name);
        mkdirSync(dirname(target), { recursive: true });
        cpSync(join(root, name), target, { verbatimSymlinks: true });
    }
    symlinkSync(join(root, 'node_modules'), join(copy, 'node_modules'), 'dir');
    probe('baseline');

    for (const folder of folders) {
        rmSync(join(copy, folder), { recursive: true });
        console.log(`Removed ${folder}`);
    }

    // Substitute the two source compositions in the disposable copy. The
    // v2 page, legacy link viewer and retired HTTP handlers are production code.
    writeFileSync(
        join(copy, 'src/lib/search/legacySearchComposition.ts'),
        "export { legacySearch } from './retiredSearchComposition.ts';\n",
    );
    writeFileSync(
        join(copy, 'src/lib/proxy/legacyPublicRoutes.ts'),
        "export * from './retiredPublicRoutes.ts';\n",
    );

    execFileSync(
        process.execPath,
        ['node_modules/typescript/bin/tsc', '--noEmit', '--incremental', 'false'],
        {
            cwd: copy,
            stdio: 'inherit',
        },
    );
    probe('retired');
} finally {
    rmSync(copy, { recursive: true });
}
