/**
 * GET /api/cms/preview (preview.ts): who can turn draft mode on. Draft mode
 * throws outside a request, so a handler that turned it on would reject here.
 */
import '../../test/serverModules.ts';

import assert from 'node:assert/strict';
import { test } from 'node:test';

const { draftClient } = await import('../draft.ts');
const { createPreviewHandler } = await import('../preview.ts');

const LINK = 'https://developmentfinance.org/api/cms/preview?sanity-preview-pathname=%2Fabout';

const verdict = (allowed: boolean) => ({
    allowed,
    limit: 30,
    remaining: allowed ? 29 : 0,
    reset: 60,
});

test("only a link with the Studio's secret turns draft mode on", async () => {
    const client = () =>
        draftClient(
            { projectId: 'abc123', dataset: 'development' },
            { SANITY_READ_TOKEN: 'token' },
        );
    const statusOf = async (deps: Parameters<typeof createPreviewHandler>[0]) =>
        (await createPreviewHandler(deps)(new Request(LINK))).status;

    for (const [deps, status] of [
        [{ client: () => null, hit: async () => verdict(true) }, 404],
        [{ client, hit: async () => verdict(false) }, 429],
        [{ client, hit: async () => verdict(true) }, 401],
    ] as const) {
        assert.equal(await statusOf(deps), status);
    }
});
