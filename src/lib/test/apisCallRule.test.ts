/**
 * The `dfo/apis-call` lint rule (scripts/eslint/apisCall.mjs) under the repository's own ESLint
 * configuration: a module that reads dfo-apis calls no fetch directly, whatever its name.
 *
 * The run type-checks the project, so this file takes several seconds.
 */
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

import { ESLint } from 'eslint';

const cwd = fileURLToPath(new URL('../../../', import.meta.url));
const eslint = new ESLint({ cwd });

/** The callees the rule refuses in `source`, read as the module `file`. */
const refused = async (source: string, file = 'src/lib/search/graphReads.ts') => {
    const [result] = await eslint.lintText(source, { filePath: `${cwd}${file}` });

    assert.ok(result);
    assert.deepEqual(
        result.messages.filter(({ fatal }) => fatal),
        [],
    );

    const lines = source.split('\n');

    return result.messages
        .filter(({ ruleId }) => ruleId === 'dfo/apis-call')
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
    // A module that reads the site's own routes alone is outside the rule.
    assert.deepEqual(await refused(source, 'src/lib/search/searchClient.ts'), []);
});
