import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { passedRun } from '../../../scripts/passed-tree.mjs';

const REPOSITORY = 'example/website';
const PUSHED = 'a'.repeat(40);
const HEAD = 'b'.repeat(40);
const PARENT = 'c'.repeat(40);
const NOW = Date.parse('2030-01-10T00:00:00Z');

/** GitHub's answers for a push whose tree passed on its merged pull request. */
function answers() {
    const pull = {
        number: 7,
        merge_commit_sha: PUSHED,
        merged_at: '2030-01-09T12:00:00Z' as string | null,
        base: { ref: 'v2' },
        head: { sha: HEAD, ref: 'feat/x', repo: { full_name: REPOSITORY } as object | null },
    };
    const run = {
        id: 1,
        head_sha: HEAD,
        head_branch: 'feat/x',
        head_repository: { full_name: REPOSITORY },
        event: 'pull_request',
        status: 'completed',
        conclusion: 'success' as string | null,
        created_at: '2030-01-09T11:00:00Z',
    };
    return {
        merged: [pull],
        pushed: { tree: { sha: 'tree' }, parents: [{ sha: PARENT }, { sha: HEAD }] },
        head: { tree: { sha: 'tree' } },
        compare: { behind_by: 0 as number | undefined },
        sharing: [pull],
        runs: { workflow_runs: [run] },
    };
}
type Answers = ReturnType<typeof answers>;

const PATHS: Record<string, keyof Answers> = {
    [`commits/${PUSHED}/pulls`]: 'merged',
    [`git/commits/${PUSHED}`]: 'pushed',
    [`git/commits/${HEAD}`]: 'head',
    [`compare/${PARENT}...${HEAD}`]: 'compare',
    pulls: 'sharing',
    'actions/workflows/ci.yml/runs': 'runs',
};

function lookup(change: (github: Answers) => void = () => {}, broken?: keyof Answers) {
    const github = answers();
    change(github);
    const fetch = async (url: string | URL | Request) => {
        const path = new URL(String(url)).pathname.replace(`/repos/${REPOSITORY}/`, '');
        const key = PATHS[path];
        assert.ok(key, `unexpected request: ${path}`);
        return key === broken ? new Response('{}', { status: 503 }) : Response.json(github[key]);
    };
    return passedRun({ repository: REPOSITORY, sha: PUSHED, token: 't', now: NOW, fetch });
}

test('a tree that passed on its merged pull request is found', async () => {
    assert.equal((await lookup()).id, 1);
});

const doubts: Record<string, (github: Answers) => void> = {
    'no pull request': (g) => (g.merged = []),
    'several merged pull requests': (g) => g.merged.push({ ...g.merged[0], number: 8 }),
    'a pull request that only contains the commit': (g) => (g.merged[0].merge_commit_sha = PARENT),
    'an unmerged pull request': (g) => (g.merged[0].merged_at = null),
    'another base': (g) => (g.merged[0].base.ref = 'dev'),
    'a fork': (g) => (g.merged[0].head.repo = { full_name: 'fork/website' }),
    'a deleted fork': (g) => (g.merged[0].head.repo = null),
    'another tree': (g) => (g.head.tree.sha = 'other'),
    'a head behind v2': (g) => (g.compare.behind_by = 1),
    'an unreadable comparison': (g) => (g.compare.behind_by = undefined),
    'a second pull request from the head': (g) =>
        g.sharing.push({ ...g.sharing[0], number: 8, base: { ref: 'main' } }),
    'no run': (g) => (g.runs.workflow_runs = []),
    'a run of another branch at the head': (g) => (g.runs.workflow_runs[0].head_branch = 'y'),
    'a failed run': (g) => (g.runs.workflow_runs[0].conclusion = 'failure'),
    'a skipped run': (g) => (g.runs.workflow_runs[0].conclusion = 'skipped'),
    'a cancelled run': (g) => (g.runs.workflow_runs[0].conclusion = 'cancelled'),
    'a run in progress': (g) =>
        Object.assign(g.runs.workflow_runs[0], { status: 'in_progress', conclusion: null }),
    'a newer failed run': (g) =>
        g.runs.workflow_runs.push({
            ...g.runs.workflow_runs[0],
            conclusion: 'failure',
            created_at: '2030-01-09T11:30:00Z',
        }),
    'a run seven days old': (g) => (g.runs.workflow_runs[0].created_at = '2030-01-03T00:00:00Z'),
    'a run without a date': (g) => (g.runs.workflow_runs[0].created_at = ''),
};

test('any doubt refuses the tree', async (t) => {
    for (const [name, change] of Object.entries(doubts)) {
        await t.test(name, () => assert.rejects(lookup(change)));
    }
});

test('a failed request refuses the tree', async (t) => {
    for (const key of Object.keys(answers()) as (keyof Answers)[]) {
        await t.test(key, () => assert.rejects(lookup(undefined, key), /503/));
    }
});

test('the script answers false and exits 0 when it cannot look', (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'passed-tree-'));
    t.after(() => rmSync(dir, { force: true, recursive: true }));
    const output = join(dir, 'output');
    const { status } = spawnSync(process.execPath, ['scripts/passed-tree.mjs'], {
        env: { ...process.env, GITHUB_TOKEN: '', GITHUB_OUTPUT: output },
    });
    assert.equal(status, 0);
    assert.equal(readFileSync(output, 'utf8'), 'passed=false\n');
});

/** One job's `if` from deploy-v2.yml, as a function of the workflow's contexts. */
function condition(job: string) {
    const workflow = readFileSync('.github/workflows/deploy-v2.yml', 'utf8');
    const block = workflow.split(`\n  ${job}:\n`)[1]?.split(/\n  \w+:\n/)[0];
    const source = block?.match(/\n    if: >-\n((?: {6,}.*\n)+)/)?.[1];
    assert.ok(source, `${job} has no folded if`);
    return new Function('needs', 'vars', 'github', 'cancelled', `return (${source});`);
}

const RESULTS = ['success', 'failure', 'cancelled', 'skipped'];

test('the deploy runs only on passed CI or a passed tree', () => {
    const deploy = condition('deploy');
    const ready = {
        ci: 'success',
        lookup: 'success',
        passed: 'false',
        contract_copies: 'success',
        tip: 'success',
        current: 'true',
        attempt: '2',
        enabled: 'true',
        ref: 'refs/heads/v2',
        cancelled: false,
    };
    const run = (change: Partial<typeof ready>) => {
        const state = { ...ready, ...change };
        return deploy(
            {
                ci: { result: state.ci },
                passed_tree: { result: state.lookup, outputs: { passed: state.passed } },
                contract_copies: { result: state.contract_copies },
                tip: { result: state.tip, outputs: { current: state.current, attempt: state.attempt } },
            },
            { DEPLOY_V2: state.enabled },
            { ref: state.ref, run_attempt: '2' },
            () => state.cancelled,
        );
    };

    for (const ci of RESULTS) {
        for (const lookup of RESULTS) {
            for (const passed of ['true', 'false', '']) {
                const expected =
                    ci === 'success' ||
                    (ci === 'skipped' && lookup === 'success' && passed === 'true');
                assert.equal(run({ ci, lookup, passed }), expected, `${ci} ${lookup} ${passed}`);
            }
        }
    }
    for (const result of RESULTS.slice(1)) {
        assert.equal(run({ contract_copies: result }), false);
        assert.equal(run({ tip: result }), false);
    }
    assert.equal(run({ current: 'false' }), false);
    assert.equal(run({ attempt: '1' }), false);
    assert.equal(run({ enabled: '' }), false);
    assert.equal(run({ ref: 'refs/heads/dev' }), false);
    assert.equal(run({ cancelled: true }), false);
});

test('CI runs unless the lookup found a passed tree', () => {
    const ci = condition('ci');
    for (const result of RESULTS) {
        for (const passed of ['true', 'false', '']) {
            const needs = { passed_tree: { result, outputs: { passed } } };
            assert.equal(
                ci(needs, {}, {}, () => false),
                !(result === 'success' && passed === 'true'),
                `${result} ${passed}`,
            );
        }
    }
});
