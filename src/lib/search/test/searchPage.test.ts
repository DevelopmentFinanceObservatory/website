/**
 * The search page a `/data` URL renders (searchPage.ts), and the v1 page's
 * read of a share (fetchSearchShare): a stored link opens on the page for
 * its stored format whatever V2_SEARCH_ENABLED says, and the v1 page never
 * replays a v2 answer's share.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { fetchSearchShare } from '../searchClient.ts';
import { searchPageFor } from '../searchPage.ts';

for (const [name, link, page] of [
    ['an edited v1 permalink', { permalink: true, shareFormat: null }, ['v1', 'v1', 'v1']],
    ['a v1 share', { permalink: false, shareFormat: 1 }, ['v1', 'v1', 'v1']],
    ['a v2 share', { permalink: false, shareFormat: 2 }, ['v1', 'v2', 'v2']],
    ['a plain question', { permalink: false, shareFormat: null }, ['v1', 'v1', 'v2']],
] as const) {
    test(`searchPageFor: ${name} opens by its format, not the switch`, () => {
        const pages = [
            { searchV2: false, versions: false },
            { searchV2: false, versions: true },
            { searchV2: true, versions: true },
        ].map((switches) => searchPageFor({ ...switches, ...link }));

        assert.deepEqual(pages, page);
    });
}

test("the v1 page opens a v2 answer's share as no share, so it sends no replay", async (t) => {
    const ref = { partIndex: 0, variableText: null, specId: 'spec_a', contentVersion: null };
    const bodies: Record<string, unknown> = {
        v1: { id: 'v1', mode: 'live', query: 'aid', refs: [{ ...ref, identity: { shape: {} } }] },
        v2: {
            id: 'v2',
            mode: 'live',
            query: 'aid',
            identityVersion: 2,
            refs: [{ ...ref, identity: { identity_version: 2 } }],
        },
    };
    t.mock.method(globalThis, 'fetch', async (url: string) =>
        Response.json(bodies[url.split('/').at(-1)!]),
    );

    assert.equal((await fetchSearchShare('v1'))?.id, 'v1');
    assert.equal(await fetchSearchShare('v2'), null);
});
