// Checks that vendor/developmentfinance-client.provenance.json says where the
// vendored @developmentfinance/client tarball came from, and that it agrees
// with the tarball and its vendoring commit. CI also checks both upstream
// histories and the proxy codes served by the site. This needs the full
// git history, because it reads the subject of the last commit that touched the
// tarball, which must name the sdk commit as "sdk <hash>", as the vendoring
// commits do ("chore(deps): vendor the client at sdk 82701c8").
//
//   node scripts/check-client-provenance.mjs
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { gunzipSync } from 'node:zlib';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const PROVENANCE = 'vendor/developmentfinance-client.provenance.json';
const PACKAGE_NAME = '@developmentfinance/client';
const SHA = /^[0-9a-f]{40}$/;
const SUBJECT_SHA = /\bsdk ([0-9a-f]{7,40})\b/;

const failures = [];
const fail = (message) => failures.push(message);

const provenance = JSON.parse(readFileSync(path.join(ROOT, PROVENANCE), 'utf8'));
const pkg = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8'));

// The provenance names the tarball package.json installs.
const spec = pkg.dependencies?.[PACKAGE_NAME] ?? '';
const installed = spec.startsWith('file:vendor/') ? spec.slice('file:vendor/'.length) : null;
if (installed === null) {
    fail(`package.json does not install ${PACKAGE_NAME} from file:vendor/ (found "${spec}")`);
} else if (provenance.package !== installed || path.basename(installed) !== installed) {
    fail(`${PROVENANCE} names "${provenance.package}" but package.json installs "${installed}"`);
}
const tarball = `vendor/${provenance.package}`;
if (!existsSync(path.join(ROOT, tarball))) {
    fail(`${tarball} does not exist`);
}

// Both revisions are full commit hashes.
for (const key of ['sdk', 'apis']) {
    if (provenance[key]?.repository !== `https://github.com/DevelopmentFinanceObservatory/${key}`) {
        fail(`${PROVENANCE}: unexpected ${key} repository`);
    }
    const commit = provenance[key]?.commit;
    if (typeof commit !== 'string' || !SHA.test(commit)) {
        fail(
            `${PROVENANCE}: ${key}.commit must be a full 40-character commit hash (found ${JSON.stringify(commit)})`,
        );
    }
}

// The last commit that touched the tarball names the same sdk commit.
if (failures.length === 0) {
    const log = execFileSync('git', ['log', '-1', '--format=%H%n%s', '--', tarball], {
        cwd: ROOT,
        encoding: 'utf8',
    }).trim();
    if (log === '') {
        fail(
            `no commit touches ${tarball}; the check needs the full git history (fetch-depth: 0 in CI)`,
        );
    } else {
        const [hash, subject] = log.split('\n');
        const named = SUBJECT_SHA.exec(subject)?.[1];
        if (named === undefined) {
            fail(
                `commit ${hash.slice(0, 7)} vendored ${tarball} but its subject does not name the sdk commit ` +
                    `as "sdk <hash>": "${subject}"`,
            );
        } else if (!provenance.sdk.commit.startsWith(named)) {
            fail(
                `commit ${hash.slice(0, 7)} vendored ${tarball} at sdk ${named}, but ${PROVENANCE} records ` +
                    `sdk ${provenance.sdk.commit.slice(0, 7)}; update the provenance file with the commit the tarball was built from`,
            );
        }
    }
}

if (failures.length === 0) {
    const packaged = execFileSync('tar', ['-xOf', tarball, 'package/dist/contract-source'], {
        cwd: ROOT,
        encoding: 'utf8',
    }).trim();
    if (packaged !== provenance.apis.commit)
        fail('The package and provenance name different apis revisions');
}

// A commit can exist via a pull request even after a squash drops its ancestry.
function upstream(key, file, target) {
    const revision = provenance[key].commit;
    const api = (resource, field) =>
        execFileSync(
            'gh',
            ['api', `repos/DevelopmentFinanceObservatory/${key}/${resource}`, '--jq', field],
            {
                encoding: 'utf8',
            },
        );
    const status = api(`compare/${revision}...${target}?per_page=1`, '.status').trim();
    if (!['ahead', 'identical'].includes(status)) {
        fail(`${key} ${target} does not include ${revision}`);
    }
    const content = api(`contents/${file}?ref=${revision}`, '.content');
    return Buffer.from(content, 'base64').toString('utf8');
}

// Build only after both revisions pass the ancestry checks. An isolated
// checkout excludes local source edits, stale dist files and installed packages.
function checkRebuild() {
    const dir = mkdtempSync(path.join(tmpdir(), 'client-rebuild-'));
    try {
        const { repository, commit } = provenance.sdk;
        const git = (...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8' });
        git('init', '--quiet');
        git('fetch', '--quiet', '--depth=1', repository, commit);
        git('checkout', '--quiet', '--detach', 'FETCH_HEAD');
        if (git('rev-parse', 'HEAD').trim() !== commit) throw new Error('Wrong sdk checkout');

        const cwd = path.join(dir, 'typescript');
        const pnpm = (...args) => execFileSync('pnpm', args, { cwd, stdio: 'inherit' });
        pnpm('install', '--frozen-lockfile');
        pnpm('build');
        pnpm('pack', '--pack-destination', dir);

        // Gzip output can vary with the runner's zlib. Compare the entire tar
        // stream, including every file's path, mode and contents.
        const packed = gunzipSync(readFileSync(path.join(dir, provenance.package)));
        const vendored = gunzipSync(readFileSync(path.join(ROOT, tarball)));
        if (!packed.equals(vendored)) fail('The vendored client differs from the rebuilt sdk');
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
}

if (process.argv.length > 2 && failures.length === 0) {
    const [, , option, target] = process.argv;
    if (option !== '--upstream' || !['main', 'v2'].includes(target)) {
        throw new Error('Expected --upstream main or --upstream v2');
    }
    if (upstream('sdk', 'contract/SOURCE', target).trim() !== provenance.apis.commit) {
        fail('The sdk commit pins a different apis revision');
    }
    const codes = JSON.parse(upstream('apis', 'contract/client/proxy-codes.json', target));
    const local = JSON.parse(
        readFileSync(path.join(ROOT, 'src/lib/proxy/proxy-codes.json'), 'utf8'),
    );
    if (!isDeepStrictEqual(codes, local))
        fail('The vendored proxy codes differ from the apis contract');
    if (failures.length === 0) checkRebuild();
}

if (failures.length > 0) {
    for (const message of failures) console.error(`FAIL  ${message}`);
    process.exit(1);
}
console.log(
    `ok    ${tarball} from sdk ${provenance.sdk.commit.slice(0, 7)}, apis ${provenance.apis.commit.slice(0, 7)}`,
);
