/** The v2 search page and the read-only viewer for old links. */
import assert from 'node:assert/strict';
import test from 'node:test';

import { fetchSearchShare } from '../searchClient.ts';

test("the legacy share reader replays a v2 answer's share by the v1 answer it holds, and never its v2 parts", async (t) => {
    const ref = { partIndex: 0, variableText: null, specId: 'spec_a', contentVersion: null };
    const v1Ref = { ...ref, variableText: 'aid', specId: 'spec_v1', identity: { shape: {} } };
    const v2 = {
        mode: 'snapshot',
        query: 'aid',
        createdAt: 'now',
        identityVersion: 2,
        refs: [{ ...ref, identity: { identity_version: 2 } }],
    };
    const bodies: Record<string, unknown> = {
        v1: { id: 'v1', mode: 'live', query: 'aid', refs: [{ ...ref, identity: { shape: {} } }] },
        v2: { ...v2, id: 'v2', v1Refs: [v1Ref] },
        bare: { ...v2, id: 'bare', v1Refs: [] },
    };
    t.mock.method(globalThis, 'fetch', async (url: string) =>
        Response.json(bodies[url.split('/').at(-1)!]),
    );

    assert.equal((await fetchSearchShare('v1'))?.id, 'v1');
    assert.deepEqual(await fetchSearchShare('v2'), {
        id: 'v2',
        mode: 'snapshot',
        query: 'aid',
        createdAt: 'now',
        refs: [v1Ref],
    });
    assert.equal(await fetchSearchShare('bare'), null);
});
