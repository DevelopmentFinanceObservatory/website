/**
 * `scripts/check-contract-copies.mjs` over a tree of its own, with a `gh` that
 * serves the apis files from a directory per ref and, as `gh api` does, replaces
 * the escaped control characters of a JSON body.
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import test, { type TestContext } from 'node:test';

const SCRIPT = 'scripts/check-contract-copies.mjs';
const SOURCE = 'src/lib/proxy/contract-source.json';
const CODES = 'src/lib/proxy/proxy-codes.json';
const TOMBSTONES = 'src/lib/proxy/route-tombstones.json';
const STRICT = 'src/lib/search/v2/test/fixtures/runtime-openapi.strict.json';
const COMMIT = 'a'.repeat(40);

const GH = `#!/usr/bin/env node
const { readFileSync, existsSync } = require('node:fs');
const resource = process.argv[3].replace('repos/DevelopmentFinanceObservatory/apis/', '');
const answer = (text) => process.stdout.write(text.replaceAll('\\\\u0000', '^@'));
if (resource.startsWith('compare/')) {
    answer(readFileSync('upstream/status', 'utf8'));
} else if (resource.startsWith('git/blobs/')) {
    const file = Buffer.from(resource.slice('git/blobs/'.length), 'base64url').toString();
    answer(JSON.stringify({ content: readFileSync(file, 'base64') }));
} else {
    const [, path, ref] = /^contents\\/(.+)\\?ref=(.+)$/.exec(resource);
    const file = 'upstream/' + ref + '/' + path;
    if (!existsSync(file)) {
        console.error('gh: Not Found (HTTP 404)');
        process.exit(1);
    }
    const raw = process.argv.some((option) => option.includes('raw'));
    answer(
        raw
            ? readFileSync(file, 'utf8')
            : JSON.stringify({ sha: Buffer.from(file).toString('base64url') }),
    );
}
`;

const checkout = (t: TestContext) => {
    const cwd = mkdtempSync(join(tmpdir(), 'contract-copies-'));
    t.after(() => rmSync(cwd, { force: true, recursive: true }));

    const write = (file: string, text: string, mode?: number) => {
        mkdirSync(dirname(join(cwd, file)), { recursive: true });
        writeFileSync(join(cwd, file), text, { mode });
    };

    mkdirSync(join(cwd, 'scripts'));
    copyFileSync(SCRIPT, join(cwd, SCRIPT));
    write('bin/gh', GH, 0o755);
    write('upstream/status', 'ahead');
    write(SOURCE, JSON.stringify({ apis_commit: COMMIT }));
    for (const [copy, path] of [
        [CODES, 'contract/client/proxy-codes.json'],
        [TOMBSTONES, 'contract/client/route-tombstones.json'],
        [STRICT, 'contract/v2/openapi.strict.json'],
    ] as const) {
        write(copy, `{ "from": "${path}", "pattern": "[^\\\\u0000]" }`);
        for (const ref of [COMMIT, 'v2']) {
            write(`upstream/${ref}/${path}`, `{"from":"${path}","pattern":"[^\\\\u0000]"}`);
        }
    }

    const check = (...args: string[]) =>
        spawnSync(process.execPath, [SCRIPT, ...args], {
            cwd,
            env: { ...process.env, PATH: `${join(cwd, 'bin')}${delimiter}${process.env.PATH}` },
            encoding: 'utf8',
        });

    return { cwd, write, check };
};

test('contract copies: matching copies pass, at either place apis keeps the client contract', (t) => {
    const { cwd, check } = checkout(t);

    assert.equal(check().status, 0);
    assert.equal(check('--upstream', 'v2').status, 0);

    for (const ref of [COMMIT, 'v2']) {
        const from = join(cwd, 'upstream', ref, 'contract/client');

        cpSync(
            from,
            join(cwd, 'upstream', ref, 'packages/client-contract/src/dfo_client_contract'),
            { recursive: true },
        );
        rmSync(from, { recursive: true });
    }

    const moved = check('--upstream', 'v2');

    assert.equal(moved.status, 0, moved.stderr);
});

const FAULTS: [string, string, string, string[]][] = [
    ['a short hash', SOURCE, '{"apis_commit":"c5a5d4e"}', []],
    ['a commit the branch lost', 'upstream/status', 'diverged', ['--upstream', 'v2']],
    ['an edited proxy codes copy', CODES, '{}', ['--upstream', 'v2']],
    ['an edited route table copy', TOMBSTONES, '{}', ['--upstream', 'v2']],
    ['an edited contract copy', STRICT, '{}', ['--upstream', 'v2']],
    [
        'proxy codes the branch has changed',
        'upstream/v2/contract/client/proxy-codes.json',
        '{}',
        ['--upstream', 'v2'],
    ],
];

for (const [name, file, text, args] of FAULTS) {
    test(`contract copies: ${name} fails the check`, (t) => {
        const { write, check } = checkout(t);

        write(file, text);

        const { status, stderr } = check(...args);

        assert.equal(status, 1);
        assert.match(stderr, /^FAIL /);
    });
}
