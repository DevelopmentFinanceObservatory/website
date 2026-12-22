import assert from 'node:assert/strict';
import { test } from 'node:test';

import { missing, named } from '../missing.ts';

const copy = {
    _id: 'homePage',
    _type: 'homePage',
    hero: { _type: 'hero', lines: ['A', 'B'], phoneLines: ['A', 'B'], description: 'Text' },
    seo: { _type: 'seo', title: 'Title', description: 'Description' },
};

test('missing lists the fields a document lacks, inside objects too', () => {
    const rows: [string, Record<string, unknown>, Record<string, unknown>][] = [
        ['a whole object', { _id: 'homePage', hero: copy.hero }, { seo: copy.seo }],
        [
            'a field inside an object',
            { hero: copy.hero, seo: { _type: 'seo', title: 'Mine' } },
            { 'seo.description': 'Description' },
        ],
        ['an edited list', { hero: { ...copy.hero, lines: ['Mine'] }, seo: copy.seo }, {}],
        ['a field holding null', { hero: { ...copy.hero, description: null }, seo: copy.seo }, {}],
        ['a field of another kind', { hero: 'text', seo: copy.seo }, {}],
    ];

    for (const [name, document, expected] of rows) {
        assert.deepEqual(missing(copy, document), expected, name);
    }
});

test('named keeps the fields a name covers', () => {
    const fields = {
        'hero.phoneLines': ['A'],
        seo: copy.seo,
        seoImage: 'Image',
        'stats.indicators': 'Indicators',
    };

    assert.deepEqual(
        named(fields, 'homePage', ['homePage.seo', 'homePage.stats', 'aboutPage.hero']),
        {
            seo: copy.seo,
            'stats.indicators': 'Indicators',
        },
    );
});
