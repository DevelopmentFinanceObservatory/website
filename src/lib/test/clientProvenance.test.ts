import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

test('the client package, vendoring commit and API provenance must agree', (t) => {
    const cwd = mkdtempSync(join(tmpdir(), 'client-provenance-'));
    t.after(() => rmSync(cwd, { force: true, recursive: true }));
    const script = 'scripts/check-client-provenance.mjs';
    const record = 'vendor/developmentfinance-client.provenance.json';
    const provenance = JSON.parse(readFileSync(record, 'utf8'));
    mkdirSync(join(cwd, 'scripts'));
    mkdirSync(join(cwd, 'vendor'));
    for (const file of [script, 'package.json', `vendor/${provenance.package}`]) {
        copyFileSync(file, join(cwd, file));
    }
    const git = (...args: string[]) => execFileSync('git', args, { cwd });
    git('init', '-q');
    git('add', 'vendor');
    git(
        '-c',
        'user.name=Tester',
        '-c',
        'user.email=test@example.org',
        'commit',
        '--no-gpg-sign',
        '-qm',
        `chore(deps): vendor client at sdk ${provenance.sdk.commit.slice(0, 7)}`,
    );

    const check = () => {
        writeFileSync(join(cwd, record), JSON.stringify(provenance));
        return spawnSync(process.execPath, [script], { cwd }).status;
    };
    assert.equal(check(), 0);
    const pin = provenance.apis.commit;
    provenance.apis.commit = '1'.repeat(40);
    assert.equal(check(), 1);
    provenance.apis.commit = pin;
    provenance.apis.repository = 'https://github.com/DevelopmentFinanceObservatory/spec-kit';
    assert.equal(check(), 1);
});
