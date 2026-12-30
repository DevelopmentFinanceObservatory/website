/** The search page a `/data` URL renders (searchPage.ts), by the flags and
 *  the link's format. */
import assert from 'node:assert/strict';
import test from 'node:test';

import { linkFormatOf, searchPageFor } from '../searchPage.ts';

for (const [name, link, page] of [
    ['a v1 share', { shareFormat: 1 }, ['v1', 'v1', 'v1', 'v2']],
    ['a v2 share', { shareFormat: 2 }, ['v1', 'v2', 'v1', 'v2']],
    ['a v1 dataset link', { shareFormat: null, linkFormat: 1 }, ['v1', 'v1', 'v1', 'v2']],
    ['a v2 dataset link', { shareFormat: null, linkFormat: 2 }, ['v1', 'v2', 'v1', 'v2']],
    ['a plain question', { shareFormat: null }, ['v1', 'v1', 'v1', 'v2']],
] as const) {
    test(`searchPageFor chooses the reader for ${name} under each flag combination`, () => {
        const pages = [
            { searchV2: false, versions: false },
            { searchV2: false, versions: true },
            { searchV2: true, versions: false },
            { searchV2: true, versions: true },
        ].map((switches) => searchPageFor({ ...switches, ...link }));

        assert.deepEqual(pages, page);
    });
}

test('a v2 snapshot uses the v1 page with search on and versions off', () => {
    assert.equal(searchPageFor({ searchV2: true, versions: false, shareFormat: 2 }), 'v1');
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
