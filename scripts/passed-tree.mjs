// Says whether ci.yml already passed on the tree a push to v2 brings, so
// deploy-v2.yml can skip a repeated run. It writes `passed=true` or
// `passed=false` to GITHUB_OUTPUT.
//
// A pull request's run tests the merge of its head and its base. The answer is
// true only when that merge is the pushed tree: the push is the merge of one
// pull request into v2, the head already holds the v2 commit it was merged
// into, and both trees are equal. The newest ci.yml run on that head must have
// succeeded within MAX_AGE_DAYS. Any other finding, and any error, answers
// false, which runs ci.yml.
//
//   GITHUB_TOKEN=... GITHUB_REPOSITORY=owner/name GITHUB_SHA=... node scripts/passed-tree.mjs
import { appendFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const BASE = 'v2';
const MAX_AGE_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;
const TIMEOUT_MS = 20_000;

function need(condition, reason) {
    if (!condition) throw new Error(reason);
}

/** Resolves to the run that tested the tree, and throws with the reason when none did. */
export async function passedRun({
    repository,
    sha,
    token,
    now = Date.now(),
    fetch = globalThis.fetch,
}) {
    need(repository && sha && token, 'the repository, commit or token is missing');

    const api = async (path) => {
        const response = await fetch(`https://api.github.com/repos/${repository}/${path}`, {
            headers: {
                accept: 'application/vnd.github+json',
                authorization: `Bearer ${token}`,
            },
            signal: AbortSignal.timeout(TIMEOUT_MS),
        });
        need(response.ok, `GitHub answered ${response.status} for ${path}`);
        return response.json();
    };

    const merged = (await api(`commits/${sha}/pulls?per_page=100`)).filter(
        (pull) => pull.merge_commit_sha === sha && pull.merged_at && pull.base.ref === BASE,
    );
    need(merged.length === 1, `${merged.length} pull requests merged into ${BASE} as this commit`);
    const { number, head } = merged[0];
    need(head.repo?.full_name === repository, `#${number} comes from another repository`);

    const [pushed, tested] = await Promise.all([
        api(`git/commits/${sha}`),
        api(`git/commits/${head.sha}`),
    ]);
    need(
        pushed.tree.sha && pushed.tree.sha === tested.tree.sha,
        `the head of #${number} holds another tree`,
    );

    const { behind_by: behind } = await api(
        `compare/${pushed.parents[0].sha}...${head.sha}?per_page=1`,
    );
    need(behind === 0, `the head of #${number} was not level with ${BASE}`);

    // Another pull request from the same head shares its runs but may merge it
    // into another base.
    const query = new URLSearchParams({
        head: `${repository.split('/')[0]}:${head.ref}`,
        state: 'all',
        per_page: '100',
    });
    const sharing = (await api(`pulls?${query}`)).filter((pull) => pull.head.sha === head.sha);
    need(
        sharing.length === 1 && sharing[0].number === number,
        `#${number} is not the only pull request from its head`,
    );

    const { workflow_runs: runs } = await api(
        `actions/workflows/ci.yml/runs?head_sha=${head.sha}&event=pull_request&per_page=100`,
    );
    const run = runs.toSorted((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))[0];
    need(run, `ci.yml has no run on the head of #${number}`);
    need(
        run.head_sha === head.sha &&
            run.event === 'pull_request' &&
            run.head_repository?.full_name === repository &&
            run.head_branch === head.ref,
        `run ${run.id} belongs to another head`,
    );
    need(
        run.status === 'completed' && run.conclusion === 'success',
        `run ${run.id} is ${run.conclusion ?? run.status}`,
    );
    const age = now - Date.parse(run.created_at);
    need(age < MAX_AGE_DAYS * DAY_MS, `run ${run.id} is over ${MAX_AGE_DAYS} days old`);

    return run;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
    let passed = false;
    try {
        const run = await passedRun({
            repository: process.env.GITHUB_REPOSITORY,
            sha: process.env.GITHUB_SHA,
            token: process.env.GITHUB_TOKEN,
        });
        passed = true;
        console.log(`::notice::CI passed on this tree in run ${run.id}, so it does not run again.`);
    } catch (error) {
        console.log(`::notice::CI runs in full: ${error.message}.`);
    }
    if (process.env.GITHUB_OUTPUT) {
        appendFileSync(process.env.GITHUB_OUTPUT, `passed=${passed}\n`);
    }
}
