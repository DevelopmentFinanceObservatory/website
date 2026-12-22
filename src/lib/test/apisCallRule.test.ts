/**
 * The `dfo/apis-call` lint rule (scripts/eslint/apisCall.mjs) under the repository's own ESLint
 * configuration: a module that reads dfo-apis calls no fetch directly, whatever its name. The last
 * test covers the rule that a console call takes an error through src/lib/failure.ts.
 *
 * The run type-checks the project, so this file takes several seconds.
 */
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

import { ESLint } from 'eslint';

const cwd = fileURLToPath(new URL('../../../', import.meta.url));
const eslint = new ESLint({ cwd });

/** The callees the rule refuses in `source`, read as the module `file`. */
const refused = async (
    source: string,
    file = 'src/lib/search/graphReads.ts',
    rule = 'dfo/apis-call',
) => {
    const [result] = await eslint.lintText(source, { filePath: `${cwd}${file}` });

    assert.ok(result);
    assert.deepEqual(
        result.messages.filter(({ fatal }) => fatal),
        [],
    );

    const lines = source.split('\n');

    return result.messages
        .filter(({ ruleId }) => ruleId === rule)
        .map(({ line, column, endColumn }) =>
            lines[line - 1]?.slice(column - 1, (endColumn ?? 0) - 1),
        );
};

test('a module that reads dfo-apis calls no fetch directly', async () => {
    const source = [
        "import { apisCall } from '../apis/call.ts';",
        "import { apisFetch } from '../apisAuth.ts';",
        'type Narrow = (url: string) => Promise<{ status: number; ok: boolean; json: () => Promise<unknown> }>;',
        'export const parameter = (fetchImpl: typeof fetch) => fetchImpl("/v2");',
        'export const renamed = ({ reach }: { reach: Narrow }) => reach("/v2");',
        'export const property = (backend: { fetch?: typeof fetch }) => backend.fetch?.("/v2");',
        'export const global = () => fetch("/v2");',
        'export const imported = () => apisFetch("/v2");',
        'export const chosen = (a: Narrow, b: Narrow) => (Math.random() > 1 ? a : b)("/v2");',
        'const own = async (url: string) => apisCall(fetch, url);',
        'export const allowed = (fetchImpl: Narrow) => [own("/v2"), apisCall(fetchImpl, "/v2")];',
    ].join('\n');

    assert.deepEqual(await refused(source), [
        'fetchImpl',
        'reach',
        'backend.fetch',
        'fetch',
        'apisFetch',
        'Math.random() > 1 ? a : b',
    ]);
    // A module the configuration names is outside the rule.
    assert.deepEqual(await refused(source, 'src/lib/search/searchClient.ts'), []);
});

test('the rule covers every module of src, db and scripts, components included', async () => {
    const source = 'export const read = () => fetch("/v2");';

    for (const file of [
        'src/app/v2/[[...path]]/route.ts',
        'src/components/organisms/DataSearch/v2/VersionPanel.tsx',
        'db/card-cite-backfill.ts',
        'scripts/open-pool.ts',
    ]) {
        assert.ok(existsSync(`${cwd}${file}`), file);
        assert.deepEqual(await refused(source, file), ['fetch'], file);
    }
});

test("a call that names the site's /api routes passes, and one that names another does not", async () => {
    const source = [
        'const base = "https://apis.test";',
        'export const own = (id: string) => [fetch("/api/share"), fetch(`/api/share/${id}`), fetch(`${base}/api/share/${id}`)];',
        'export const other = (id: string) => [fetch(`${base}/v2/${id}`), fetch(`${base}${id}`), fetch(id)];',
    ].join('\n');

    assert.deepEqual(await refused(source), ['fetch', 'fetch', 'fetch']);
});

test('a console call logs no error as it stands', async () => {
    const source = [
        "import { failureText } from '../failure.ts';",
        'export const log = (error: Error) => {',
        "    console.error('read failed', error);",
        "    console.warn('read failed', { error });",
        '    console.error(`read failed: ${error}`);',
        "    console.error('read failed', { error: String(error) });",
        '    console.error(JSON.stringify({ reason: error.message }));',
        "    console.error('read failed', failureText(error), error.name);",
        '};',
    ].join('\n');
    const errors = ['error', 'error', 'error', 'error', 'error.message'];

    for (const file of ['src/lib/library/withdraw.ts', 'db/connection.ts', 'db/event-export.ts']) {
        assert.deepEqual(await refused(source, file, 'no-restricted-syntax'), errors);
    }
});
