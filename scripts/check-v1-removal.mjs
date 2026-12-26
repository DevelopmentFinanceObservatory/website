import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
    cpSync,
    linkSync,
    lstatSync,
    mkdirSync,
    mkdtempSync,
    readdirSync,
    readFileSync,
    readlinkSync,
    realpathSync,
    rmSync,
    symlinkSync,
    writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const args = process.argv.slice(2);
assert.ok(args.length === 0 || (args.length === 1 && args[0] === '--browser'));
const browser = args.includes('--browser');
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

// The stripped Next build resolves dependencies from inside its own root. Hardlink the
// installed files and recreate their relative symlinks so neither build touches the other.
const linkDependencies = (source, target) => {
    mkdirSync(target);
    for (const entry of readdirSync(source, { withFileTypes: true })) {
        const from = join(source, entry.name);
        const to = join(target, entry.name);
        if (entry.isDirectory()) linkDependencies(from, to);
        else if (entry.isSymbolicLink()) symlinkSync(readlinkSync(from), to);
        else linkSync(from, to);
    }
};

try {
    for (const name of paths) {
        const target = join(copy, name);
        mkdirSync(dirname(target), { recursive: true });
        cpSync(join(root, name), target, { verbatimSymlinks: true });
    }
    if (browser) linkDependencies(join(root, 'node_modules'), join(copy, 'node_modules'));
    else symlinkSync(join(root, 'node_modules'), join(copy, 'node_modules'), 'dir');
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

    if (browser) {
        execFileSync(process.execPath, ['node_modules/next/dist/bin/next', 'build'], {
            cwd: copy,
            env: {
                PATH: process.env.PATH,
                NEXT_TELEMETRY_DISABLED: '1',
                SEARCH_API_BASE: 'http://127.0.0.1:9',
                BETTER_AUTH_SECRET: 'build-only-placeholder-signs-nothing',
                BETTER_AUTH_URL: 'http://localhost:3000',
            },
            stdio: 'inherit',
            timeout: 240_000,
        });
        execFileSync(
            process.execPath,
            [
                '--test',
                '--import',
                './src/lib/test/replyCheck.ts',
                'scripts/v1-removal-browser.test.ts',
            ],
            { cwd: copy, stdio: 'inherit', timeout: 120_000 },
        );
    }
} finally {
    rmSync(copy, { recursive: true });
}
