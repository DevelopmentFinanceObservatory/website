import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';

import { build } from 'esbuild';

const root = resolve(import.meta.dirname, '..');
assert.equal(process.cwd(), root, 'Run the import check from the website root');
const src = join(root, 'src');
const entries = readdirSync(src, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => relative(src, join(entry.parentPath, entry.name)))
    .filter(
        (name) =>
            /\.tsx?$/.test(name) &&
            !/(?:\.d|\.test|\.spec)\.tsx?$/.test(name) &&
            !name.split('/').some((part) => ['test', 'tests', '__tests__'].includes(part)),
    )
    .sort();
assert.ok(entries.length > 0, 'No website source modules to import');

const scratch = mkdtempSync(join(tmpdir(), 'dfo-v1-imports-'));
const output = join(scratch, 'modules');
const require = createRequire(import.meta.url);
try {
    await build({
        absWorkingDir: root,
        entryPoints: entries.map((entry) => join(src, entry)),
        outbase: src,
        outdir: output,
        outExtension: { '.js': '.mjs' },
        bundle: true,
        splitting: true,
        treeShaking: false,
        platform: 'node',
        format: 'esm',
        packages: 'external',
        loader: { '.css': 'empty', '.scss': 'empty', '.svg': 'text' },
        plugins: [
            {
                name: 'next-import-boundaries',
                setup(builder) {
                    builder.onResolve({ filter: /^(?:server-only|client-only)$/ }, ({ path }) => ({
                        path,
                        namespace: 'boundary',
                    }));
                    builder.onLoad({ filter: /.*/, namespace: 'boundary' }, () => ({
                        contents: '',
                    }));
                    // Next supplies the react-server renderer in its server build. This probe
                    // imports the client components in the same process, without rendering.
                    builder.onResolve(
                        { filter: /^react-server-dom-webpack\/server$/ },
                        ({ path }) => ({
                            path,
                            namespace: 'rsc',
                        }),
                    );
                    builder.onLoad({ filter: /.*/, namespace: 'rsc' }, () => ({
                        contents:
                            'export function renderToReadableStream() { throw new Error("RSC rendering requires Next"); }',
                    }));
                    builder.onResolve({ filter: /^@fontsource\/.*\.css$/ }, ({ path }) => ({
                        path: require.resolve(path),
                    }));
                },
            },
        ],
    });
    symlinkSync(join(root, 'node_modules'), join(scratch, 'node_modules'), 'dir');
    const runner = join(scratch, 'import.mjs');
    const complete = `Imported ${entries.length} website source modules with network access disabled`;
    const modules = entries.map((entry) => [
        entry,
        `./modules/${entry.replace(/\.tsx?$/, '.mjs')}`,
    ]);
    writeFileSync(
        runner,
        `import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
registerHooks({
    resolve(specifier, context, nextResolve) {
        // Next's app router uses the compiled React, including ViewTransition.
        const react = /^(react(?:-dom)?)(?:\\/([a-z-]+))?$/.exec(specifier);
        if (react) {
            return nextResolve('next/dist/compiled/' + react[1] + '/' + (react[2] ?? 'index') + '.js', context);
        }
        const nextEntry = context.conditions.includes('import') && /^next\\/[a-z0-9_/-]+$/.test(specifier);
        return nextResolve(nextEntry ? specifier + '.js' : specifier, context);
    },
});
assert.equal(process.permission.has('net'), false, 'Network access must be disabled');
for (const [source, url] of ${JSON.stringify(modules)}) {
    try {
        await import(url);
    } catch (cause) {
        throw new Error('Cannot import src/' + source, { cause });
    }
}
console.log(${JSON.stringify(complete)});
`,
    );
    const result = execFileSync(process.execPath, ['--permission', '--allow-fs-read=*', runner], {
        cwd: root,
        env: {
            SEARCH_API_BASE: process.env.SEARCH_API_BASE ?? 'https://apis.test',
            BETTER_AUTH_URL: 'http://localhost:3000',
            BETTER_AUTH_SECRET: 'test-import-only-placeholder-signs-nothing',
        },
        stdio: ['ignore', 'pipe', 'inherit'],
        encoding: 'utf8',
        timeout: 60_000,
    });
    assert.ok(
        result.trimEnd().endsWith(complete),
        'The import process stopped before checking all modules',
    );
    process.stdout.write(result);
} finally {
    rmSync(scratch, { recursive: true, force: true });
}
