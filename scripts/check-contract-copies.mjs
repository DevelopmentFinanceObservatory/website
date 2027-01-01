// Checks the files copied from the apis repository against the commit
// src/lib/proxy/contract-source.json names. Without an option it checks only that the commit is a
// full hash. With --upstream it reads GitHub through `gh`.
//
// node scripts/check-contract-copies.mjs [--upstream main|v2]
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';

const SOURCE = 'src/lib/proxy/contract-source.json';
const PROXY_CODES = 'src/lib/proxy/proxy-codes.json';

const clientContract = (file) =>
    ['contract/client', 'packages/client-contract/src/dfo_client_contract'].map(
        (directory) => `${directory}/${file}`,
    );
const COPIES = {
    [PROXY_CODES]: clientContract('proxy-codes.json'),
    'src/lib/proxy/route-tombstones.json': clientContract('route-tombstones.json'),
    'src/lib/search/v2/test/fixtures/runtime-openapi.strict.json': [
        'contract/v2/openapi.strict.json',
    ],
};

const readLocal = (file) =>
    JSON.parse(readFileSync(new URL(`../${file}`, import.meta.url), 'utf8'));
const api = (resource, ...options) =>
    execFileSync(
        'gh',
        ['api', `repos/DevelopmentFinanceObservatory/apis/${resource}`, ...options],
        { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] },
    );

// As base64, because `gh api` replaces escaped control characters, which the patterns have.
const readUpstream = ([path, ...others], ref) => {
    try {
        const { sha } = JSON.parse(api(`contents/${path}?ref=${ref}`));
        const { content } = JSON.parse(api(`git/blobs/${sha}`));
        return JSON.parse(Buffer.from(content, 'base64').toString('utf8'));
    } catch (error) {
        if (others.length > 0 && String(error.stderr).includes('HTTP 404')) {
            return readUpstream(others, ref);
        }
        throw error;
    }
};

// A squash can drop a commit that GitHub still serves through its pull request, so the branch's
// history is checked before the files.
const upstreamFailures = (commit, branch) => {
    const status = api(`compare/${commit}...${branch}?per_page=1`, '--jq', '.status').trim();
    if (!['ahead', 'identical'].includes(status)) return [`apis ${branch} does not hold ${commit}`];

    const changed = Object.entries(COPIES)
        .filter(([copy, paths]) => !isDeepStrictEqual(readLocal(copy), readUpstream(paths, commit)))
        .map(([copy]) => `${copy} differs from apis at ${commit}`);
    const current = isDeepStrictEqual(
        readLocal(PROXY_CODES),
        readUpstream(COPIES[PROXY_CODES], branch),
    );

    return current ? changed : [...changed, `${PROXY_CODES} differs from apis ${branch}`];
};

const [option, branch, ...rest] = process.argv.slice(2);
if (
    option !== undefined &&
    (option !== '--upstream' || !['main', 'v2'].includes(branch) || rest.length > 0)
) {
    throw new Error('Expected --upstream main or --upstream v2');
}

const { apis_commit: commit } = readLocal(SOURCE);
const failures = !/^[0-9a-f]{40}$/.test(commit)
    ? [`${SOURCE}: apis_commit must be a full commit hash (found ${JSON.stringify(commit)})`]
    : branch
      ? upstreamFailures(commit, branch)
      : [];

for (const message of failures) console.error(`FAIL  ${message}`);
if (failures.length > 0) process.exit(1);
console.log(
    `ok    contract copies name apis ${commit.slice(0, 7)}${branch ? `, on ${branch}` : ''}`,
);
