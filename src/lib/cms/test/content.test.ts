import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

import { SITE_ORIGIN } from '../../site.ts';
import {
    type CollectionType,
    DOCUMENT_IDS,
    type DocumentId,
    documentOf,
    documentsOf,
    headlineWidth,
    isLibraryHref,
    type Items,
    itemsOf,
    LIMITS,
    readDocument,
    readItem,
    type Refusal,
    SITE_PAGES,
    sitePathOf,
    siteCopyOf,
} from '../content.ts';

const documents = documentsOf(
    readFileSync(new URL('fixtures/copy.ndjson', import.meta.url), 'utf8'),
);

/** The copy file's document `id` with the field at `path` set to `value`,
 *  or taken out when `value` is undefined. */
const withField = (id: DocumentId, path: string, value: unknown): unknown => {
    const document = structuredClone(documentOf(documents, id)) as Record<string, unknown>;
    const keys = path.split(/[.[\]]+/).filter(Boolean);
    const last = keys.pop() ?? '';
    let at = document;

    for (const key of keys) {
        at = at[key] as Record<string, unknown>;
    }

    if (value === undefined) {
        delete at[last];
    } else {
        at[last] = value;
    }

    return document;
};

const copyOf = <Id extends DocumentId>(id: Id, document: unknown) => {
    const read = readDocument(id, document);

    assert.ok(read.ok, JSON.stringify(read));

    return read.copy;
};

const refusalOf = (id: DocumentId, document: unknown): Refusal | null => {
    const read = readDocument(id, document);

    return read.ok ? null : read.refusal;
};

const long = (limit: number) => 'x'.repeat(limit + 1);

/** The first `count` items of an array field of the copy file's About page. */
const aboutItems = (field: string, count: number): unknown[] =>
    ((documentOf(documents, 'aboutPage') as Record<string, unknown[]>)[field] ?? []).slice(
        0,
        count,
    );

const block = (children: unknown[], markDefs: unknown[] = []) => ({
    _key: 'b',
    _type: 'block',
    children,
    markDefs,
});

const pageLink = (label: string, href: string, header = false) => ({
    _key: label,
    _type: 'groupLink',
    label,
    kind: 'page',
    href,
    header,
});

/** The copy file's items of collection `type`, each read. */
const fileItemsOf = <Type extends CollectionType>(type: Type): Items[Type][] =>
    itemsOf(documents, type).map((document) => {
        const read = readItem(type, document);

        assert.ok(read.ok, document._id);

        return read.copy;
    });

test('every document of the copy file passes its reader', () => {
    // The order `scripts/cms-copy.ts` writes: the documents, then the items.
    assert.deepEqual(
        documents.map((document) => (document as { _type: unknown })._type),
        [...DOCUMENT_IDS, 'publication', 'publication'],
    );

    const copy = siteCopyOf({
        homePage: copyOf('homePage', documentOf(documents, 'homePage')),
        aboutPage: copyOf('aboutPage', documentOf(documents, 'aboutPage')),
        aiPolicyPage: copyOf('aiPolicyPage', documentOf(documents, 'aiPolicyPage')),
        publicationsPage: copyOf('publicationsPage', documentOf(documents, 'publicationsPage')),
        studioPage: copyOf('studioPage', documentOf(documents, 'studioPage')),
        dataPage: copyOf('dataPage', documentOf(documents, 'dataPage')),
        sourcesPage: copyOf('sourcesPage', documentOf(documents, 'sourcesPage')),
        roadmapPage: copyOf('roadmapPage', documentOf(documents, 'roadmapPage')),
        libraryPage: copyOf('libraryPage', documentOf(documents, 'libraryPage')),
        navigation: copyOf('navigation', documentOf(documents, 'navigation')),
        siteSettings: copyOf('siteSettings', documentOf(documents, 'siteSettings')),
        publication: fileItemsOf('publication'),
    });

    assert.deepEqual(copy.home.hero.lines, ['Development Finance', 'Data. Simplified.']);
    // The copy file holds no image, so no cover.
    assert.deepEqual(
        copy.publications.map(({ key, cover }) => [key, cover]),
        [
            ['publication-great-reversal', null],
            ['publication-priced-out', null],
        ],
    );
    // A link of kind `contact` writes to the contact email of the settings.
    assert.ok(
        copy.nav.groups.some(({ links }) =>
            links.some(({ href }) => href === 'mailto:data@one.org'),
        ),
    );
});

// [document, field path, value set there (undefined takes it out), the
// refusal's field, its reason]
const REFUSALS: [DocumentId, string, unknown, string, Refusal['reason']][] = [
    ['homePage', 'hero', undefined, 'hero', 'missing'],
    ['homePage', 'hero', 'text', 'hero', 'malformed'],
    ['homePage', 'hero.lines', [], 'hero.lines', 'missing'],
    ['homePage', 'hero.lines', 'fine', 'hero.lines', 'malformed'],
    ['homePage', 'hero.lines', ['a', 'b', 'c'], 'hero.lines', 'too-many'],
    ['homePage', 'hero.lines[0]', long(LIMITS.heroLine), 'hero.lines[0]', 'too-long'],
    // A line of spaces or of a zero-width space is no line.
    ['homePage', 'hero.lines[1]', '   ', 'hero.lines[1]', 'missing'],
    ['homePage', 'hero.lines[1]', '​', 'hero.lines[1]', 'missing'],
    ['homePage', 'hero.lines[1]', 3, 'hero.lines[1]', 'malformed'],
    ['homePage', 'hero.phoneLines', ['a', 'b', 'c', 'd', 'e'], 'hero.phoneLines', 'too-many'],
    [
        'homePage',
        'hero.phoneLines[0]',
        long(LIMITS.heroPhoneLine),
        'hero.phoneLines[0]',
        'too-long',
    ],
    // Lines within the letter limits that are too wide. The first two take
    // a third row on a desktop, the word runs past a tablet, the no-break
    // space makes one word of two, and the phone's line runs past a phone.
    ['homePage', 'hero.lines[0]', 'Women Win With Money', 'hero.lines[0]', 'too-long'],
    ['homePage', 'hero.lines[1]', 'DEVELOPMENT FINANCES', 'hero.lines[1]', 'too-long'],
    ['aboutPage', 'hero.lines[2]', 'Internationalisation', 'hero.lines[2]', 'too-long'],
    ['homePage', 'hero.lines[0]', 'WWWW\u00a0WWWW', 'hero.lines[0]', 'too-long'],
    ['homePage', 'hero.phoneLines[0]', 'WOMEN WIN MONEY!', 'hero.phoneLines[0]', 'too-long'],
    ['homePage', 'hero.description', long(LIMITS.description), 'hero.description', 'too-long'],
    ['homePage', 'hero.description', '', 'hero.description', 'missing'],
    ['homePage', 'hero.scrollLabel', long(LIMITS.label), 'hero.scrollLabel', 'too-long'],
    ['homePage', 'hero.scrollHref', '', 'hero.scrollHref', 'missing'],
    ['homePage', 'hero.credit', undefined, 'hero.credit', 'missing'],
    ['homePage', 'hero.credit.label', long(LIMITS.label), 'hero.credit.label', 'too-long'],
    ['homePage', 'hero.credit.href', undefined, 'hero.credit.href', 'missing'],
    ['homePage', 'seo', undefined, 'seo', 'missing'],
    ['homePage', 'seo.title', long(LIMITS.seoTitle), 'seo.title', 'too-long'],
    ['homePage', 'seo.description', long(LIMITS.seoDescription), 'seo.description', 'too-long'],

    // About's hero holds a third row, as no introduction takes its room.
    ['aboutPage', 'hero.lines', ['a', 'b', 'c', 'd'], 'hero.lines', 'too-many'],
    ['aboutPage', 'hero.scrollHref', '#content', 'hero.scrollHref', 'not-allowed'],
    ['aboutPage', 'sections', [], 'sections', 'missing'],
    ['aboutPage', 'sections', aboutItems('sections', 4), 'sections', 'missing'],
    ['aboutPage', 'sections[5]', { heading: 'Six' }, 'sections', 'too-many'],
    [
        'aboutPage',
        'sections[0].heading',
        long(LIMITS.sectionHeading),
        'sections[0].heading',
        'too-long',
    ],
    [
        'aboutPage',
        'sections[3].standfirst',
        long(LIMITS.standfirst),
        'sections[3].standfirst',
        'too-long',
    ],
    ['aboutPage', 'sections[1].body', [], 'sections[1].body', 'missing'],
    ['aboutPage', 'sections[1].body', [block([{ text: ' ' }])], 'sections[1].body', 'missing'],
    [
        'aboutPage',
        'sections[1].body',
        [block([{ text: long(LIMITS.sectionBody) }])],
        'sections[1].body',
        'too-long',
    ],
    [
        'aboutPage',
        'sections[3].body',
        [
            block(
                [{ text: 'Funder', marks: ['l'] }],
                [{ _key: 'l', _type: 'link', href: 'http://a.example' }],
            ),
        ],
        'sections[3].body[0].markDefs[0].href',
        'not-allowed',
    ],
    ['aboutPage', 'stats', aboutItems('stats', 2), 'stats', 'missing'],
    ['aboutPage', 'stats[0].value', long(LIMITS.statValue), 'stats[0].value', 'too-long'],
    ['aboutPage', 'stats[1].description', '', 'stats[1].description', 'missing'],
    ['aboutPage', 'stats[0].source', { label: 'IMF' }, 'stats[0].source.href', 'missing'],
    [
        'aboutPage',
        'stats[0].source',
        { label: 'IMF', href: 'https://imf.org', asOf: '2025-02-30' },
        'stats[0].source.asOf',
        'malformed',
    ],
    ['aboutPage', 'audiences[0].heading', ['a', 'b', 'c', 'd'], 'audiences[0].heading', 'too-many'],
    ['aboutPage', 'audiences[2].body', long(LIMITS.panelText), 'audiences[2].body', 'too-long'],
    ['aboutPage', 'seo', undefined, 'seo', 'missing'],
    ['aiPolicyPage', 'title', long(LIMITS.pageTitle), 'title', 'too-long'],
    ['aiPolicyPage', 'updated', '2026-11-31', 'updated', 'malformed'],
    ['aiPolicyPage', 'body', [], 'body', 'missing'],
    // The page sets one level of heading, and bulleted lists of paragraphs.
    ['aiPolicyPage', 'body[0].style', 'h3', 'body[0]', 'not-allowed'],
    ['aiPolicyPage', 'body[9].listItem', 'number', 'body[9].listItem', 'not-allowed'],
    ['aiPolicyPage', 'body[0].listItem', 'bullet', 'body[0].listItem', 'not-allowed'],
    ['aiPolicyPage', 'body[10].level', 2, 'body[10].level', 'not-allowed'],
    ['aiPolicyPage', 'body[1]', { _key: 'i', _type: 'image' }, 'body[1]', 'not-allowed'],
    [
        'aiPolicyPage',
        'body[15].markDefs[0].href',
        'http://www.one.org/info/privacy-policy/',
        'body[15].markDefs[0].href',
        'not-allowed',
    ],
    ['aiPolicyPage', 'body[1].children[0].text', long(LIMITS.policyBody), 'body', 'too-long'],
    ['aiPolicyPage', 'seo', undefined, 'seo', 'missing'],
    ['publicationsPage', 'title', long(LIMITS.pageTitle), 'title', 'too-long'],
    ['publicationsPage', 'lead', '  ', 'lead', 'missing'],
    ['publicationsPage', 'lead', long(LIMITS.pageLead), 'lead', 'too-long'],
    ['publicationsPage', 'seo', undefined, 'seo', 'missing'],
    ['studioPage', 'tabTitle', undefined, 'tabTitle', 'missing'],
    ['studioPage', 'tabTitle', long(LIMITS.seoTitle), 'tabTitle', 'too-long'],
    ['studioPage', 'eyebrow', long(LIMITS.eyebrow), 'eyebrow', 'too-long'],
    ['studioPage', 'lead', '  ', 'lead', 'missing'],
    // A visit shows three prompts, so the pool holds at least three.
    ['studioPage', 'prompts', ['One', 'Two'], 'prompts', 'missing'],
    [
        'studioPage',
        'prompts',
        Array.from({ length: LIMITS.prompts + 1 }, (_, index) => `Prompt ${index}`),
        'prompts',
        'too-many',
    ],
    ['studioPage', 'prompts[1]', long(LIMITS.prompt), 'prompts[1]', 'too-long'],
    ['studioPage', 'prompts', ['One', 'Two', ' One '], 'prompts[2]', 'not-allowed'],
    // The number of free prompts has one home, GUEST_PROMPTS.
    ['studioPage', 'guestLimit', 'You have used 5 prompts.', 'guestLimit', 'not-allowed'],
    ['studioPage', 'guestLimit', 'Used {count} of {count}.', 'guestLimit', 'malformed'],
    ['studioPage', 'guestLimit', 'Used {cuont}.', 'guestLimit', 'malformed'],
    [
        'libraryPage',
        'filters',
        { types: 'Types', topics: 'Topics', sources: 'Sources' },
        'filters.statuses',
        'missing',
    ],
    [
        'libraryPage',
        'empty',
        { none: 'None', noMatch: long(LIMITS.uiLine) },
        'empty.noMatch',
        'too-long',
    ],
    // A snapshot's line holds its publication day once, where {date} says,
    // and a live artifact's has none to hold.
    [
        'libraryPage',
        'status',
        { live: 'Live since {date}', pinned: 'Pinned on {date}' },
        'status.live',
        'malformed',
    ],
    [
        'libraryPage',
        'status',
        { live: 'Live', pinned: 'Pinned on {day}' },
        'status.pinned',
        'malformed',
    ],
    [
        'roadmapPage',
        'request.aiTools.ask',
        long(LIMITS.requestAsk),
        'request.aiTools.ask',
        'too-long',
    ],
    ['dataPage', 'title', ' ', 'title', 'missing'],
    ['dataPage', 'suggestions', undefined, 'suggestions', 'missing'],
    [
        'dataPage',
        'suggestions.label',
        long(LIMITS.suggestionsLabel),
        'suggestions.label',
        'too-long',
    ],
    [
        'dataPage',
        'suggestions.queries',
        Array.from({ length: LIMITS.suggestions + 1 }, (_, index) => `Search ${index}`),
        'suggestions.queries',
        'too-many',
    ],
    [
        'dataPage',
        'suggestions.queries[1]',
        long(LIMITS.suggestion),
        'suggestions.queries[1]',
        'too-long',
    ],
    // A page keys the chips by their text.
    [
        'dataPage',
        'suggestions.queries',
        ['Aid to Kenya', ' Aid to Kenya '],
        'suggestions.queries[1]',
        'not-allowed',
    ],
    ['dataPage', 'stats', undefined, 'stats', 'missing'],
    ['dataPage', 'stats.indicators', long(LIMITS.uiLabel), 'stats.indicators', 'too-long'],
    ['dataPage', 'stats.publishers', ' ', 'stats.publishers', 'missing'],
    ['sourcesPage', 'lead', long(LIMITS.pageLead), 'lead', 'too-long'],
    ['sourcesPage', 'seo.description', undefined, 'seo.description', 'missing'],

    ['navigation', 'groups', [], 'groups', 'missing'],
    ['navigation', 'groups[0].label', '', 'groups[0].label', 'missing'],
    ['navigation', 'groups[0].label', long(LIMITS.headerLabel), 'groups[0].label', 'too-long'],
    ['navigation', 'groups[2].links', [], 'groups[2].links', 'missing'],
    [
        'navigation',
        'groups[2].links',
        Array.from({ length: LIMITS.navLinks + 1 }, (_, index) => pageLink(`P${index}`, '/about')),
        'groups[2].links',
        'too-many',
    ],
    [
        'navigation',
        'groups[0].links[0].label',
        long(LIMITS.navLabel),
        'groups[0].links[0].label',
        'too-long',
    ],
    [
        'navigation',
        'groups[0].links[0].href',
        '//evil.example',
        'groups[0].links[0].href',
        'not-allowed',
    ],
    ['navigation', 'groups[0].links[0].kind', undefined, 'groups[0].links[0].kind', 'missing'],
    ['navigation', 'groups[0].links[0].kind', 'other', 'groups[0].links[0].kind', 'malformed'],
    // A header menu needs a link it shows, and the header leaves out the Library.
    [
        'navigation',
        'groups[0].links',
        [pageLink('Library', '/library', true)],
        'groups[0].links',
        'missing',
    ],
    ['navigation', 'headerButtons', [], 'headerButtons', 'missing'],
    [
        'navigation',
        'headerButtons[0].label',
        long(LIMITS.headerLabel),
        'headerButtons[0].label',
        'too-long',
    ],
    // The Library shows in a group alone, where the footer gates it.
    ['navigation', 'headerButtons[0].href', '/library', 'headerButtons[0].href', 'not-allowed'],
    ['navigation', 'legalLinks[1].href', '/library', 'legalLinks[1].href', 'not-allowed'],
    // A page link names a page of SITE_PAGES as the Studio lists it.
    ['navigation', 'headerButtons[0].href', '/nowhere', 'headerButtons[0].href', 'not-allowed'],
    ['navigation', 'headerButtons[0].href', '/data?x=1', 'headerButtons[0].href', 'not-allowed'],

    ['siteSettings', 'attribution', [], 'attribution', 'missing'],
    ['siteSettings', 'attribution', 'text', 'attribution', 'malformed'],
    ['siteSettings', 'attribution', [block([{ text: '   ' }])], 'attribution', 'missing'],
    [
        'siteSettings',
        'attribution',
        [block([{ text: long(LIMITS.attribution) }])],
        'attribution',
        'too-long',
    ],
    ['siteSettings', 'contactEmail', undefined, 'contactEmail', 'missing'],
    ['siteSettings', 'contactHeading', long(LIMITS.contactHeading), 'contactHeading', 'too-long'],
    ['siteSettings', 'contactLabel', long(LIMITS.navLabel), 'contactLabel', 'too-long'],
    ['siteSettings', 'contactLabel', '', 'contactLabel', 'missing'],
    ['siteSettings', 'contactEmail', '  ', 'contactEmail', 'missing'],
    ['siteSettings', 'seo', undefined, 'seo', 'missing'],
    ['siteSettings', 'seo', 'text', 'seo', 'malformed'],
    ['siteSettings', 'seo.title', undefined, 'seo.title', 'missing'],
    ['homePage', 'hero.scrollHref', '   ', 'hero.scrollHref', 'missing'],
    ['homePage', 'hero.scrollHref', 7, 'hero.scrollHref', 'malformed'],
    ['homePage', 'hero.phoneLines[0]', ' ', 'hero.phoneLines[0]', 'missing'],
    ['homePage', 'hero.credit.label', '', 'hero.credit.label', 'missing'],
    ['homePage', 'seo.title', '  ', 'seo.title', 'missing'],
    // A link to another website needs a full https address.
    ['navigation', 'groups[0].links[0].kind', 'url', 'groups[0].links[0].href', 'not-allowed'],
    ['navigation', 'legalLinks[0].label', long(LIMITS.navLabel), 'legalLinks[0].label', 'too-long'],
    [
        'navigation',
        'headerButtons',
        Array.from({ length: LIMITS.headerButtons + 1 }, (_, index) =>
            pageLink(`B${index}`, '/data'),
        ),
        'headerButtons',
        'too-many',
    ],
    [
        'navigation',
        'legalLinks',
        Array.from({ length: LIMITS.legalLinks + 1 }, (_, index) =>
            pageLink(`L${index}`, '/about'),
        ),
        'legalLinks',
        'too-many',
    ],
];

test('a field that fails refuses its whole document and is named with the reason', () => {
    for (const [id, path, value, field, reason] of REFUSALS) {
        assert.deepEqual(
            refusalOf(id, withField(id, path, value)),
            { field, reason },
            `${id} ${path}`,
        );
    }

    for (const id of DOCUMENT_IDS) {
        assert.deepEqual(refusalOf(id, null), { field: 'document', reason: 'missing' });
    }
});

test('a refusal names the first field that fails, in the order the Studio lists them', () => {
    const document = withField('homePage', 'hero.credit', undefined) as {
        hero: { lines: string[] };
    };

    document.hero.lines = [long(LIMITS.heroLine)];
    assert.deepEqual(refusalOf('homePage', document), {
        field: 'hero.lines[0]',
        reason: 'too-long',
    });

    const data = withField('dataPage', 'stats', undefined) as { suggestions: { label: string } };

    data.suggestions.label = '';
    assert.deepEqual(refusalOf('dataPage', data), {
        field: 'suggestions.label',
        reason: 'missing',
    });
});

test("the headline's width follows the site's type, a little wide", () => {
    // Widths of the headline's type in Chrome, in ems.
    const measured = {
        'Development Finance': 9.394,
        'Data. Simplified.': 7.27,
        'Women Win With Money': 10.574,
        'DEVELOPMENT FINANCES': 11.998,
        'A shared platform': 7.848,
    };

    for (const [line, width] of Object.entries(measured)) {
        assert.ok(headlineWidth(line) >= width, line);
        assert.ok(headlineWidth(line) - width < 0.15, line);
    }

    assert.equal(headlineWidth('Développement'), headlineWidth('Developpement'));
});

test('a navigation with more groups than the footer or the header holds is refused', () => {
    const navigation = documentOf(documents, 'navigation') as { groups: unknown[] };
    const [data, docs, about] = navigation.groups;

    assert.deepEqual(
        refusalOf(
            'navigation',
            withField('navigation', 'groups', [data, docs, about, about, about]),
        ),
        { field: 'groups', reason: 'too-many' },
    );
    // Data and Docs are header menus, and the header holds two.
    assert.deepEqual(
        refusalOf('navigation', withField('navigation', 'groups', [data, docs, data])),
        { field: 'groups', reason: 'too-many' },
    );
});

test('About reads its hero without an introduction, and a figure without its source', () => {
    const about = copyOf(
        'aboutPage',
        withField('aboutPage', 'hero.description', long(LIMITS.description)),
    );

    assert.deepEqual(about.hero.lines, ['A shared platform', 'for development', 'finance data']);
    assert.equal(about.hero.description, undefined);
    assert.equal(about.hero.credit, undefined);
    assert.equal(about.stats[0]?.source, null);
    // A standfirst of spaces is none.
    assert.equal(
        copyOf('aboutPage', withField('aboutPage', 'sections[3].standfirst', '  ')).sections[3]
            ?.standfirst,
        null,
    );

    const sourced = copyOf(
        'aboutPage',
        withField('aboutPage', 'stats[0].source', {
            label: 'IMF',
            href: 'https://www.imf.org/',
            asOf: '2024-02-29',
        }),
    );

    assert.deepEqual(sourced.stats[0]?.source, {
        label: 'IMF',
        href: 'https://www.imf.org/',
        asOf: '2024-02-29',
    });
});

test('a section reads its paragraphs as runs of text, without the empty ones', () => {
    const body = [
        block(
            [
                { text: 'With support from ' },
                { text: 'a funder', marks: ['l', 'strong'] },
                { text: '.', marks: ['strong'] },
            ],
            [{ _key: 'l', _type: 'link', href: 'https://funder.example.org/' }],
        ),
        block([{ text: '' }]),
        block([{ text: 'Second.' }]),
    ];

    assert.deepEqual(
        copyOf('aboutPage', withField('aboutPage', 'sections[0].body', body)).sections[0]?.body,
        [
            [
                { text: 'With support from ' },
                { text: 'a funder', href: 'https://funder.example.org/' },
                { text: '.' },
            ],
            [{ text: 'Second.' }],
        ],
    );
});

test('the AI policy reads headings, bullets, and bold, and writes in the contact email', () => {
    const body = [
        { ...block([{ text: 'Privacy' }]), style: 'h2' },
        {
            ...block([
                { text: 'No files.', marks: ['strong'] },
                { text: ' None enter.', marks: ['em'] },
            ]),
            listItem: 'bullet',
        },
        block([
            { text: 'Write to ' },
            { _key: 'e', _type: 'contactEmail' },
            { _key: 'i', _type: 'image' },
            { text: '.' },
        ]),
        block([{ text: ' ' }]),
        block([{ _key: 'f', _type: 'contactEmail' }]),
    ];
    const copy = siteCopyOf({
        homePage: copyOf('homePage', documentOf(documents, 'homePage')),
        aboutPage: copyOf('aboutPage', documentOf(documents, 'aboutPage')),
        aiPolicyPage: copyOf('aiPolicyPage', withField('aiPolicyPage', 'body', body)),
        publicationsPage: copyOf('publicationsPage', documentOf(documents, 'publicationsPage')),
        studioPage: copyOf('studioPage', documentOf(documents, 'studioPage')),
        dataPage: copyOf('dataPage', documentOf(documents, 'dataPage')),
        sourcesPage: copyOf('sourcesPage', documentOf(documents, 'sourcesPage')),
        roadmapPage: copyOf('roadmapPage', documentOf(documents, 'roadmapPage')),
        libraryPage: copyOf('libraryPage', documentOf(documents, 'libraryPage')),
        navigation: copyOf('navigation', documentOf(documents, 'navigation')),
        siteSettings: copyOf(
            'siteSettings',
            withField('siteSettings', 'contactEmail', 'press@one.org'),
        ),
        publication: [],
    });

    assert.deepEqual(copy.aiPolicy.body, [
        { kind: 'heading', spans: [{ text: 'Privacy' }] },
        { kind: 'bullet', spans: [{ text: 'No files.', strong: true }, { text: ' None enter.' }] },
        {
            kind: 'paragraph',
            spans: [
                { text: 'Write to ' },
                { text: 'press@one.org', href: 'mailto:press@one.org' },
                { text: '.' },
            ],
        },
        { kind: 'paragraph', spans: [{ text: 'press@one.org', href: 'mailto:press@one.org' }] },
    ]);
});

test('the hero button leads to an anchor its page holds or a page of the site, and nothing else', () => {
    for (const kept of ['#content', '/data', '/']) {
        assert.equal(
            copyOf('homePage', withField('homePage', 'hero.scrollHref', kept)).hero.scrollHref,
            kept,
        );
    }

    for (const refused of [
        'content',
        '#',
        // An anchor the home page does not hold leaves the button doing nothing.
        '#contnet',
        '#top',
        '/#top',
        '/data?x=1#top',
        // Only the pages of SITE_PAGES, as the Studio lists them.
        '/data/sources?x=a%20b',
        '/data/',
        '/nowhere',
        '//evil.example',
        '/library',
        // A browser asks for /library, which the hero button may not lead to.
        '/data/../library',
        // Another website opens in a new tab, under a downward arrow.
        'https://data.one.org/report',
        'javascript:alert(1)',
    ]) {
        assert.deepEqual(
            refusalOf('homePage', withField('homePage', 'hero.scrollHref', refused)),
            { field: 'hero.scrollHref', reason: 'not-allowed' },
            String(refused),
        );
    }
});

test('the credit and the funder statement link to https addresses a browser may open', () => {
    const refused = [
        'javascript:alert(1)',
        '/relative',
        'https:evil.example',
        'https://user:secret@data.one.org',
        'mailto:data@one.org',
        // Both show while the Library is closed.
        `${SITE_ORIGIN}/library`,
        `https://data.one.org/${'x'.repeat(LIMITS.href)}`,
    ];

    for (const href of refused) {
        assert.deepEqual(
            refusalOf('homePage', withField('homePage', 'hero.credit.href', href)),
            { field: 'hero.credit.href', reason: 'not-allowed' },
            href,
        );
        assert.deepEqual(
            refusalOf(
                'siteSettings',
                withField('siteSettings', 'attribution[0].markDefs[0].href', href),
            ),
            { field: 'attribution[0].markDefs[0].href', reason: 'not-allowed' },
            href,
        );
    }
});

test('a contact address that is not one plain email is refused', () => {
    assert.equal(
        copyOf('siteSettings', withField('siteSettings', 'contactEmail', ' press@one.org '))
            .contactEmail,
        'press@one.org',
    );

    for (const refused of [
        'press',
        'press@one',
        'a b@one.org',
        'x@one.org?subject=hi',
        'x@one.org?bcc=evil%40evil.org',
        'a%0Ab@one.org',
        'mailto:x@one.org',
        `${'x'.repeat(LIMITS.email)}@one.org`,
        5,
    ]) {
        assert.deepEqual(
            refusalOf('siteSettings', withField('siteSettings', 'contactEmail', refused)),
            { field: 'contactEmail', reason: 'malformed' },
            String(refused),
        );
    }
});

test('a headline without a phone breaking of its own is drawn as the wide one on a phone', () => {
    for (const phoneLines of [undefined, null, []]) {
        const { hero } = copyOf('homePage', withField('homePage', 'hero.phoneLines', phoneLines));

        assert.deepEqual(hero.phoneLines, hero.lines);
    }
});

test('the funder statement keeps its link spans, drops other marks, and joins its blocks', () => {
    const { attribution } = copyOf(
        'siteSettings',
        withField('siteSettings', 'attribution', [
            block(
                [
                    { text: 'Built by ', marks: [] },
                    { text: 'ONE Data', marks: ['k1'] },
                    { text: ' and friends', marks: ['strong'] },
                ],
                [{ _key: 'k1', _type: 'link', href: 'https://data.one.org' }],
            ),
            block([{ text: 'Second paragraph.' }]),
        ]),
    );

    assert.deepEqual(attribution, [
        { text: 'Built by ' },
        { text: 'ONE Data', href: 'https://data.one.org' },
        { text: ' and friends' },
        { text: ' ' },
        { text: 'Second paragraph.' },
    ]);

    // The space the site sets between two blocks is not counted, as in the Studio.
    const half = 'x'.repeat(LIMITS.attribution / 2);

    assert.equal(
        copyOf(
            'siteSettings',
            withField('siteSettings', 'attribution', [
                block([{ text: half }]),
                block([{ text: half }]),
            ]),
        ).attribution.length,
        3,
    );
});

test('a docs group has no links of its own, and a group may link to the Library', () => {
    const { groups } = copyOf(
        'navigation',
        withField('navigation', 'groups[1].links', [pageLink('Ignored', '//evil.example')]),
    );

    assert.deepEqual(groups[1]?.links, []);

    const library = copyOf(
        'navigation',
        withField('navigation', 'groups[0].links[3].href', ' /library '),
    );

    assert.equal(library.groups[0]?.links[3]?.href, '/library');
});

test('each page an editor may link to is a route of the site', () => {
    const app = new URL('../../../app/', import.meta.url);

    for (const { path } of SITE_PAGES) {
        const routes = [`.${path}/page.tsx`, `./(site)${path}/page.tsx`];

        assert.ok(
            routes.some((route) => existsSync(new URL(route, app))),
            path,
        );
    }
});

test('a contact link writes to the contact email of the settings', () => {
    const copy = siteCopyOf({
        homePage: copyOf('homePage', documentOf(documents, 'homePage')),
        aboutPage: copyOf('aboutPage', documentOf(documents, 'aboutPage')),
        aiPolicyPage: copyOf('aiPolicyPage', documentOf(documents, 'aiPolicyPage')),
        publicationsPage: copyOf('publicationsPage', documentOf(documents, 'publicationsPage')),
        studioPage: copyOf('studioPage', documentOf(documents, 'studioPage')),
        dataPage: copyOf('dataPage', documentOf(documents, 'dataPage')),
        sourcesPage: copyOf('sourcesPage', documentOf(documents, 'sourcesPage')),
        roadmapPage: copyOf('roadmapPage', documentOf(documents, 'roadmapPage')),
        libraryPage: copyOf('libraryPage', documentOf(documents, 'libraryPage')),
        navigation: copyOf('navigation', documentOf(documents, 'navigation')),
        siteSettings: copyOf(
            'siteSettings',
            withField('siteSettings', 'contactEmail', 'press@one.org'),
        ),
        publication: [],
    });

    const hrefs = [
        ...copy.nav.groups.flatMap(({ links }) => links),
        ...copy.nav.headerButtons,
        ...copy.nav.legalLinks,
    ].map(({ href }) => href);

    assert.ok(hrefs.includes('mailto:press@one.org'));
    assert.ok(hrefs.every((href) => href !== 'mailto:' && href !== 'mailto:data@one.org'));
});

test('an address names a page of the site by its path alone', () => {
    for (const [href, page] of [
        ['/about#team', '/about'],
        ['/data?country=KE', '/data'],
        [`${SITE_ORIGIN}/about?x=1#team`, '/about'],
        ['/data/sources/', '/data/sources'],
        [`${SITE_ORIGIN}/data/`, '/data'],
        ['/', '/'],
        [`${SITE_ORIGIN}/`, '/'],
        ['https://data.one.org/about', null],
        ['mailto:data@one.org', null],
        ['#content', null],
    ] as const) {
        assert.equal(sitePathOf(href), page, href);
    }
});

test('an address leads to the Library whatever its query, fragment or host spelling', () => {
    for (const [href, library] of [
        ['/library', true],
        ['/library/an-artifact', true],
        ['/library?type=chart', true],
        ['/library#top', true],
        ['/library-notes', false],
        ['/data', false],
        // A full address on the site's host leads to the same page.
        [`${SITE_ORIGIN}/library`, true],
        [`${SITE_ORIGIN}/library/an-artifact?type=chart`, true],
        [`${SITE_ORIGIN.replace('://', '://www.')}/library`, true],
        [`${SITE_ORIGIN}/%6cibrary`, true],
        [`${SITE_ORIGIN}./library`, true],
        [`${SITE_ORIGIN}/data`, false],
        ['https://example.org/library', false],
    ] as const) {
        assert.equal(isLibraryHref(href), library, href);
    }
});

const publication = (fields: Record<string, unknown> = {}) => ({
    ...(itemsOf(documents, 'publication')[0] ?? {}),
    _id: 'publication-a',
    cover: {
        _type: 'image',
        asset: { _ref: 'image-f1d2d2f924e986ac86fdf7b36c94bcdf32beec15-1000x1418-png' },
    },
    ...fields,
});

test('a publication reads with its cover cut to the box, or without one', () => {
    const read = readItem('publication', publication());
    const svg = readItem(
        'publication',
        publication({
            cover: {
                asset: { _ref: 'image-f1d2d2f924e986ac86fdf7b36c94bcdf32beec15-280x397-svg' },
            },
        }),
    );
    const bare = readItem('publication', publication({ cover: undefined }));

    assert.ok(read.ok && svg.ok && bare.ok);
    assert.deepEqual(read.copy.cover, {
        src: '/cms-images/f1d2d2f924e986ac86fdf7b36c94bcdf32beec15-1000x1418.png?rect=4,0,993,1418&w=840',
        width: 840,
        height: 1200,
        alt: '',
    });
    assert.deepEqual(svg.copy.cover, {
        src: '/cms-images/f1d2d2f924e986ac86fdf7b36c94bcdf32beec15-280x397.svg',
        width: 840,
        height: 1200,
        alt: '',
    });
    assert.equal(bare.copy.cover, null);
    assert.deepEqual(read.copy.authors, ['Data.one.org Research Team']);
});

test('a publication without a title, authors, a real day, a summary, a cover it can show, a report, or an order is refused', () => {
    const cases: [Record<string, unknown>, Refusal][] = [
        [{ title: ' ' }, { field: 'title', reason: 'missing' }],
        [{ title: long(LIMITS.publicationTitle) }, { field: 'title', reason: 'too-long' }],
        [{ authors: [] }, { field: 'authors', reason: 'missing' }],
        [
            { authors: Array.from({ length: LIMITS.authors + 1 }, (_, index) => `A${index}`) },
            { field: 'authors', reason: 'too-many' },
        ],
        [{ authors: ['A', long(LIMITS.author)] }, { field: 'authors[1]', reason: 'too-long' }],
        [{ date: '2026-02-30' }, { field: 'date', reason: 'malformed' }],
        [{ summary: long(LIMITS.summary) }, { field: 'summary', reason: 'too-long' }],
        [
            {
                cover: {
                    asset: { _ref: 'image-f1d2d2f924e986ac86fdf7b36c94bcdf32beec15-840x1191-png' },
                },
            },
            { field: 'cover.asset', reason: 'too-small' },
        ],
        [
            {
                cover: {
                    asset: { _ref: 'image-f1d2d2f924e986ac86fdf7b36c94bcdf32beec15-1000x1418-gif' },
                },
            },
            { field: 'cover.asset', reason: 'not-allowed' },
        ],
        [{ href: 'http://data.one.org/' }, { field: 'href', reason: 'not-allowed' }],
        [{ order: undefined }, { field: 'order', reason: 'missing' }],
    ];

    for (const [fields, refusal] of cases) {
        const read = readItem('publication', publication(fields));

        assert.deepEqual(read.ok ? null : read.refusal, refusal, JSON.stringify(fields));
    }
});

test('the publications show in their order, then by title', () => {
    const readPublication = (fields: Record<string, unknown>) => {
        const item = readItem('publication', publication(fields));

        assert.ok(item.ok);

        return item.copy;
    };
    const copy = siteCopyOf({
        homePage: copyOf('homePage', documentOf(documents, 'homePage')),
        aboutPage: copyOf('aboutPage', documentOf(documents, 'aboutPage')),
        aiPolicyPage: copyOf('aiPolicyPage', documentOf(documents, 'aiPolicyPage')),
        publicationsPage: copyOf('publicationsPage', documentOf(documents, 'publicationsPage')),
        studioPage: copyOf('studioPage', documentOf(documents, 'studioPage')),
        dataPage: copyOf('dataPage', documentOf(documents, 'dataPage')),
        sourcesPage: copyOf('sourcesPage', documentOf(documents, 'sourcesPage')),
        roadmapPage: copyOf('roadmapPage', documentOf(documents, 'roadmapPage')),
        libraryPage: copyOf('libraryPage', documentOf(documents, 'libraryPage')),
        navigation: copyOf('navigation', documentOf(documents, 'navigation')),
        siteSettings: copyOf('siteSettings', documentOf(documents, 'siteSettings')),
        publication: [
            readPublication({ _id: 'c', title: 'C', order: 2 }),
            readPublication({ _id: 'b', title: 'B', order: 1 }),
            readPublication({ _id: 'a', title: 'A', order: 1 }),
        ],
    });

    assert.deepEqual(
        copy.publications.map(({ key }) => key),
        ['a', 'b', 'c'],
    );
});

test('the Data page offers its suggested searches in order, and none from an empty list', () => {
    assert.deepEqual(copyOf('dataPage', documentOf(documents, 'dataPage')).suggestions, {
        label: 'Try',
        queries: [
            'Emergency response aid to Somalia',
            'PPG external debt service of Mozambique',
            "Rwanda's GDP per capita",
            'Life expectancy in Kenya',
            'GDP growth in Nigeria',
        ],
    });

    for (const queries of [[], undefined]) {
        assert.deepEqual(
            copyOf('dataPage', withField('dataPage', 'suggestions.queries', queries)).suggestions
                .queries,
            [],
        );
    }
});

test('the settings hold an optional share image, cut to the link preview and described', () => {
    const shareImage = {
        _type: 'image',
        asset: { _ref: 'image-f1d2d2f924e986ac86fdf7b36c94bcdf32beec15-2400x1260-jpg' },
        alt: ' People at a market ',
    };

    assert.equal(copyOf('siteSettings', documentOf(documents, 'siteSettings')).shareImage, null);
    assert.deepEqual(
        copyOf('siteSettings', withField('siteSettings', 'shareImage', shareImage)).shareImage,
        {
            src: '/cms-images/f1d2d2f924e986ac86fdf7b36c94bcdf32beec15-2400x1260.jpg?rect=0,0,2400,1260&w=1200',
            width: 1200,
            height: 630,
            alt: 'People at a market',
        },
    );
    assert.deepEqual(
        refusalOf(
            'siteSettings',
            withField('siteSettings', 'shareImage', {
                ...shareImage,
                asset: { _ref: 'image-f1d2d2f924e986ac86fdf7b36c94bcdf32beec15-800x420-jpg' },
            }),
        ),
        { field: 'shareImage.asset', reason: 'too-small' },
    );
    assert.deepEqual(
        refusalOf(
            'siteSettings',
            withField('siteSettings', 'shareImage', { ...shareImage, alt: ' ' }),
        ),
        { field: 'shareImage.alt', reason: 'missing' },
    );
});
