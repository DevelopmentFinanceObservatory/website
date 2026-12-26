/**
 * The search page a `/data` URL renders (searchPage.ts), and the v1 page's
 * read of a share (fetchSearchShare): a stored link opens on the page for
 * its stored format whatever V2_SEARCH_ENABLED says, and the v1 page replays
 * a v2 answer's share only by the v1 answer it holds.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { fetchSearchShare } from '../searchClient.ts';
import { linkFormatOf, searchPageFor } from '../searchPage.ts';

for (const [name, link, page] of [
    ['an edited v1 permalink', { permalink: true, shareFormat: null }, ['v1', 'v1', 'legacy']],
    ['a v1 share', { permalink: false, shareFormat: 1 }, ['v1', 'v1', 'legacy']],
    ['a v2 share', { permalink: false, shareFormat: 2 }, ['v1', 'v2', 'v2']],
    [
        'a v1 dataset link',
        { permalink: false, shareFormat: null, linkFormat: 1 },
        ['v1', 'v1', 'v2'],
    ],
    [
        'a v2 dataset link',
        { permalink: false, shareFormat: null, linkFormat: 2 },
        ['v1', 'v2', 'v2'],
    ],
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

test('a v2 snapshot uses the v1 page with search on and versions off', () => {
    assert.equal(
        searchPageFor({ searchV2: true, versions: false, permalink: false, shareFormat: 2 }),
        'v1',
    );
});

test("the v1 page replays a v2 answer's share by the v1 answer it holds, and never its v2 parts", async (t) => {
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

test("linkFormatOf reads a dataset link as the v2 page's only when it says so", () => {
    for (const [query, format] of [
        ['spec=spec_a&v=cv_1', 1],
        ['spec=spec_a&v=cv_1&iv=2', 2],
        ['spec=spec_a&iv=1', 1],
        ['q=aid&iv=2', null],
    ] as const) {
        assert.equal(linkFormatOf(new URLSearchParams(query)), format, query);
    }
});

test('an old dataset link respects the v1 rollout switch and version availability', () => {
    const link = { permalink: false, shareFormat: null, linkFormat: 1 } as const;
    assert.equal(searchPageFor({ ...link, searchV2: true, versions: false }), 'legacy');
    assert.equal(searchPageFor({ ...link, searchV2: false, versions: true }), 'v1');
});
