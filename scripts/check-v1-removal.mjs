import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
    cpSync,
    existsSync,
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

import { build } from 'esbuild';

const root = resolve(import.meta.dirname, '..');
const args = process.argv.slice(2);
const [mode = '--check'] = args;
assert.ok(args.length <= 1 && ['--check', '--browser', '--tests', '--write'].includes(mode));
const browser = mode === '--browser';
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
const entries = readFileSync(join(root, 'v1-folders.txt'), 'utf8')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'));
assert.ok(entries.length, 'v1-folders.txt must name at least one path');
assert.equal(new Set(entries).size, entries.length, 'v1-folders.txt contains duplicates');
const compositions = new Map([
    [
        'src/lib/search/legacySearchComposition.ts',
        "export { legacySearch } from './retiredSearchComposition.ts';\n",
    ],
    ['src/lib/proxy/legacyPublicRoutes.ts', "export * from './retiredPublicRoutes.ts';\n"],
]);
const retired = [...compositions].every(
    ([name, text]) => readFileSync(join(root, name), 'utf8') === text,
);

for (const entry of entries) {
    assert.match(
        entry,
        /^(?:src|e2e)(?:\/[A-Za-z0-9_-]+)+(?:\.test)?(?:\.tsx?)?$/,
        `Invalid v1 path: ${entry}`,
    );
    assert.ok(!entries.some((other) => entry.startsWith(`${other}/`)), `Nested v1 path: ${entry}`);
    const included = paths.some((name) => name === entry || name.startsWith(`${entry}/`));
    assert.equal(included, !retired, `Unexpected v1 path state: ${entry}`);
    if (retired) continue;
    const path = join(root, entry);
    const stat = lstatSync(path);
    assert.ok(
        (stat.isDirectory() || stat.isFile()) && realpathSync(path) === path,
        `Invalid v1 path: ${entry}`,
    );
}

const strip = (directory) => {
    for (const entry of entries) rmSync(join(directory, entry), { recursive: true });
    for (const [name, text] of compositions) writeFileSync(join(directory, name), text);
};

if (mode === '--write') {
    assert.ok(!retired, 'This tree has already removed v1');
    assert.equal(
        execFileSync('git', ['status', '--porcelain'], { cwd: root }).length,
        0,
        'Use a clean checkout',
    );
    const ignored = gitFiles('--others', '--ignored', '--exclude-standard', '--', ...entries);
    assert.deepEqual(ignored, [], 'Listed paths contain ignored files');
    strip(root);
    process.exit(0);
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

// The source modules Next's entry points load, type-only imports left out. A module that
// only removed code loads still compiles, so tsc cannot show that the list misses it.
const reached = async (directory) => {
    const special =
        /^src\/(?:proxy|instrumentation|app\/(?:.*\/)?(?:page|layout|route|template|default|loading|error|global-error|not-found|sitemap|robots|manifest|opengraph-image|icon))\.tsx?$/;
    const { metafile } = await build({
        absWorkingDir: directory,
        entryPoints: [
            ...readdirSync(join(directory, 'src'), { recursive: true })
                .map((name) => `src/${name}`)
                .filter((name) => special.test(name)),
            'instrumentation-client.ts',
            'sentry.server.config.ts',
            'sentry.edge.config.ts',
        ],
        bundle: true,
        write: false,
        metafile: true,
        outdir: 'out',
        platform: 'node',
        format: 'esm',
        packages: 'external',
        loader: { '.css': 'empty', '.scss': 'empty', '.svg': 'empty' },
        logLevel: 'error',
    });
    return Object.keys(metafile.inputs).filter((name) => name.startsWith('src/'));
};

try {
    for (const name of paths) {
        const target = join(copy, name);
        mkdirSync(dirname(target), { recursive: true });
        cpSync(join(root, name), target, { verbatimSymlinks: true });
    }
    if (browser) linkDependencies(join(root, 'node_modules'), join(copy, 'node_modules'));
    else symlinkSync(join(root, 'node_modules'), join(copy, 'node_modules'), 'dir');
    if (!retired) {
        probe('baseline');
        const before = await reached(copy);
        strip(copy);
        const after = new Set(await reached(copy));
        assert.deepEqual(
            before.filter((name) => !after.has(name) && existsSync(join(copy, name))),
            [],
            'Only v1 loads these modules, so v1-folders.txt must name them',
        );
    }
    if (mode === '--tests') {
        execFileSync('pnpm', ['test'], { cwd: copy, stdio: 'inherit' });
    } else {
        execFileSync(
            process.execPath,
            ['node_modules/typescript/bin/tsc', '--noEmit', '--incremental', 'false'],
            {
                cwd: copy,
                stdio: 'inherit',
            },
        );
        probe('retired');
        if (mode === '--check') {
            execFileSync(process.execPath, ['scripts/v1-removal-imports.mjs'], {
                cwd: copy,
                stdio: 'inherit',
                env: { ...process.env, SEARCH_API_BASE: 'https://apis.test' },
            });
        }
    }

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
                'e2e/studio-replay/legacySearch.test.ts',
            ],
            { cwd: copy, stdio: 'inherit', timeout: 120_000 },
        );
    }
} finally {
    rmSync(copy, { recursive: true });
}
