/** `/s/<id>/download?revision=N` of a component: the version whose bundle it serves. */
import '../../../lib/test/serverModules.ts';

import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';

import {
    COMPONENT_BASE,
    componentJson,
    datasetRef,
    problemReply,
} from '../../../lib/test/contractBodies.ts';

Object.assign(process.env, {
    SEARCH_API_BASE: 'https://apis.test',
    TRUSTED_PROXY_HOPS: '0',
    CALLER_HMAC_KEY: 'test-hmac-key',
    V2_COMPONENTS_ENABLED: 'true',
});

registerHooks({
    resolve: (specifier, context, nextResolve) =>
        specifier === '@/lib/auth/session'
            ? {
                  url: 'data:text/javascript,export const getUser = async () => null;',
                  shortCircuit: true,
              }
            : nextResolve(specifier, context),
});

const { NextRequest } = await import('next/server.js');
const { GET } = await import('../[id]/download/route.ts');

const CARD = 'comp_00000000000000000000000001';
const SPEC = `spec_${'a'.repeat(32)}`;
const FIRST = `cv_${'1'.repeat(32)}`;
const SECOND = `cv_${'2'.repeat(32)}`;

test("a component's download reads the version of the revision asked for", async (t) => {
    const asked: string[] = [];
    const entry = (revision: number, version: string) => ({
        revision,
        version,
        created_at: '2026-12-17T00:00:00Z',
    });

    t.mock.method(console, 'error', () => {});
    t.mock.method(globalThis, 'fetch', async (input: string | URL) => {
        const { pathname, searchParams } = new URL(input);

        if (pathname !== `/v2/components/${CARD}`) {
            asked.push(pathname);

            return problemReply(404, 'version_unknown');
        }

        const component = {
            ...COMPONENT_BASE,
            id: CARD,
            kind: 'line',
            source: { dataset: datasetRef(SPEC) },
        };

        // Only the current revision states what it is drawn on, and only it lists the others.
        return componentJson(
            searchParams.get('revision') === '1'
                ? { ...component, revisions: [entry(1, FIRST)] }
                : {
                      ...component,
                      revision: 2,
                      revisions: [entry(1, FIRST), entry(2, FIRST)],
                      drawn_on: { version: SECOND, since: '2026-12-18T00:00:00Z' },
                  },
        );
    });

    for (const [revision, version] of [
        [1, FIRST],
        [2, SECOND],
    ] as const) {
        await GET(new NextRequest(`https://site.test/s/${CARD}/download?revision=${revision}`), {
            params: Promise.resolve({ id: CARD }),
        });
        assert.deepEqual(asked.splice(0), [`/v2/datasets/${SPEC}/versions/${version}`]);
    }
});
