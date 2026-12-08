import assert from 'node:assert/strict';
import { test } from 'node:test';

import { documents } from '../../../../scripts/cms-seed.ts';
import { SITE_ORIGIN } from '../../site.ts';
import {
    DEFAULTS,
    isLibraryHref,
    LIMITS,
    parseSiteCopy,
    SITE_COPY_QUERY,
    sitePathOf,
} from '../content.ts';

/** The home page's hero as read from a hero module that holds `fields`. */
const heroOf = (fields: Record<string, unknown>) =>
    parseSiteCopy({ home: { hero: fields } }).home.hero;

const block = (children: unknown[], markDefs: unknown[] = []) => ({
    _type: 'block',
    children,
    markDefs,
});

test('an answer that holds nothing reads as the defaults', () => {
    for (const raw of [null, undefined, 'text', [], {}, { home: null, settings: 7 }]) {
        assert.deepEqual(parseSiteCopy(raw), DEFAULTS);
    }
});

test('each field is read on its own and the rest keep their defaults', () => {
    const copy = parseSiteCopy({
        home: { hero: { lines: ['  One line  '], description: '' }, seo: { title: 'A title' } },
        settings: { contactLabel: 'Write to us' },
    });

    assert.deepEqual(copy.home.hero.lines, ['One line']);
    // No phone breaking was given, so the phone draws the edited headline.
    assert.deepEqual(copy.home.hero.phoneLines, ['One line']);
    assert.equal(copy.home.hero.description, DEFAULTS.home.hero.description);
    assert.deepEqual(copy.home.seo, { ...DEFAULTS.home.seo, title: 'A title' });
    assert.equal(copy.contactLabel, 'Write to us');
    assert.equal(copy.contactHeading, DEFAULTS.contactHeading);
    assert.deepEqual(copy.nav, DEFAULTS.nav);
    assert.deepEqual(copy.attribution, DEFAULTS.attribution);
});

test('a headline that would not fit the hero keeps the default', () => {
    const tooLong = 'x'.repeat(LIMITS.heroLine + 1);
    const tooMany = Array.from({ length: LIMITS.heroLines + 1 }, () => 'line');

    for (const lines of [[], [tooLong], tooMany, ['fine', ''], ['fine', 3], 'fine']) {
        assert.deepEqual(heroOf({ lines }).lines, DEFAULTS.home.hero.lines);
    }

    // A line of spaces or of a zero-width space is no line.
    for (const blank of ['   ', '\u200b']) {
        assert.deepEqual(heroOf({ lines: ['fine', blank] }).lines, DEFAULTS.home.hero.lines);
    }

    // A phone breaking is read only beside a headline that was read, so the
    // two never state different headlines.
    assert.deepEqual(heroOf({ lines: [tooLong], phoneLines: ['Edited'] }), DEFAULTS.home.hero);

    // The phone's lines have their own, looser bounds.
    const phone = Array.from({ length: LIMITS.heroPhoneLines }, () => 'line');

    const withPhone = (phoneLines: string[]) =>
        heroOf({ lines: ['Edited'], phoneLines }).phoneLines;

    assert.deepEqual(withPhone(phone), phone);
    // A phone breaking past its bounds is drawn as the wide headline.
    assert.deepEqual(withPhone([...phone, 'line']), ['Edited']);
    assert.deepEqual(withPhone(['x'.repeat(LIMITS.heroPhoneLine + 1)]), ['Edited']);
});

test('the credit needs a label and an address a browser may open', () => {
    const credit = (value: unknown) => heroOf({ credit: value }).credit;

    assert.deepEqual(credit({ label: 'ONE Data', href: 'https://data.one.org' }), {
        label: 'ONE Data',
        href: 'https://data.one.org',
    });

    for (const refused of [
        { label: 'ONE Data' },
        { label: 'ONE Data', href: 'javascript:alert(1)' },
        { label: 'ONE Data', href: '/relative' },
        { label: 'ONE Data', href: 'https:evil.example' },
        { label: 'ONE Data', href: 'https://user:secret@data.one.org' },
        { label: 'ONE Data', href: 'mailto:data@one.org' },
        // The credit shows while the Library is closed.
        { label: 'ONE Data', href: `${SITE_ORIGIN}/library` },
        { label: 'ONE Data', href: `https://data.one.org/${'x'.repeat(LIMITS.href)}` },
        { label: 'x'.repeat(LIMITS.label + 1), href: 'https://data.one.org' },
        { label: '', href: 'https://data.one.org' },
    ]) {
        assert.deepEqual(credit(refused), DEFAULTS.home.hero.credit);
    }
});

test('the funder statement keeps its links and drops an address that is no link', () => {
    const read = (attribution: unknown) => parseSiteCopy({ settings: { attribution } }).attribution;

    assert.deepEqual(
        read([
            block(
                [
                    { text: 'Built by ', marks: [] },
                    { text: 'ONE Data', marks: ['k1'] },
                    { text: ' and ', marks: ['strong'] },
                    { text: 'someone', marks: ['k2'] },
                    { text: ' in the Library', marks: ['k3'] },
                ],
                [
                    { _key: 'k1', _type: 'link', href: 'https://data.one.org' },
                    { _key: 'k2', _type: 'link', href: 'javascript:alert(1)' },
                    // The footer shows while the Library is closed.
                    { _key: 'k3', _type: 'link', href: `${SITE_ORIGIN}/library` },
                ],
            ),
            block([{ text: 'Second paragraph.' }]),
        ]),
        [
            { text: 'Built by ' },
            { text: 'ONE Data', href: 'https://data.one.org' },
            { text: ' and ' },
            { text: 'someone' },
            { text: ' in the Library' },
            { text: ' ' },
            { text: 'Second paragraph.' },
        ],
    );

    for (const empty of [[], [block([])], [block([{ text: '   ' }])], 'text']) {
        assert.deepEqual(read(empty), DEFAULTS.attribution);
    }

    assert.deepEqual(
        read([block([{ text: 'x'.repeat(LIMITS.attribution + 1) }])]),
        DEFAULTS.attribution,
    );

    // The space the site sets between two blocks is not counted, as in the Studio.
    const half = 'x'.repeat(LIMITS.attribution / 2);

    assert.equal(read([block([{ text: half }]), block([{ text: half }])]).length, 3);
});

test('a contact address that is not an email keeps the default', () => {
    const read = (contactEmail: unknown) =>
        parseSiteCopy({ settings: { contactEmail } }).contactEmail;

    assert.equal(read(' press@one.org '), 'press@one.org');

    for (const refused of [
        '',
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
        assert.equal(read(refused), DEFAULTS.contactEmail);
    }
});

test('every field of the copy comes out of the seed documents', () => {
    // Every string of the defaults holds an "a" or an "o". With both replaced
    // in the seed, a field the seed lacks or misnames shows up as the
    // untouched default.
    const marked = <T>(value: T): T =>
        JSON.parse(
            // A link's `kind` is a word of the schema, and `mailto:` is a scheme.
            JSON.stringify(value, (key, member: unknown) =>
                typeof member === 'string' && key !== 'kind'
                    ? member
                          .replace(/a/g, '4')
                          .replace(/o/g, '0')
                          .replace(/^m4ilt0:/, 'mailto:')
                    : member,
            ),
        ) as T;
    const [home, navigation, settings] = marked(documents);

    assert.deepEqual(parseSiteCopy({ home, navigation, settings }), marked(DEFAULTS));
    assert.deepEqual(
        documents.map(({ _id, _type }) => [_id, _type]),
        [
            ['homePage', 'homePage'],
            ['navigation', 'navigation'],
            ['siteSettings', 'siteSettings'],
        ],
    );

    // The query asks each document for every field the seed writes, so a
    // field renamed in the reader and the seed alone is caught here.
    for (const { _id, _type, ...fields } of documents) {
        const asked = SITE_COPY_QUERY.split(`*[_id == "${_id}"][0]{`)[1]?.split('}')[0] ?? '';

        assert.deepEqual(
            Object.keys(fields).filter((name) => !asked.split(/[\s,]+/).includes(name)),
            [],
            _type,
        );
    }
});

test('a label, an introduction or a title past its limit keeps the default', () => {
    const copy = parseSiteCopy({
        home: {
            hero: {
                description: 'x'.repeat(LIMITS.description + 1),
                scrollLabel: 'x'.repeat(LIMITS.label + 1),
            },
            seo: {
                title: 'x'.repeat(LIMITS.seoTitle + 1),
                description: 'x'.repeat(LIMITS.seoDescription + 1),
            },
        },
        settings: {
            contactHeading: 'x'.repeat(LIMITS.contactHeading + 1),
            contactLabel: 'x'.repeat(LIMITS.navLabel + 1),
        },
    });

    assert.equal(copy.home.hero.description, DEFAULTS.home.hero.description);
    assert.equal(copy.home.hero.scrollLabel, DEFAULTS.home.hero.scrollLabel);
    assert.equal(copy.home.seo.title, DEFAULTS.home.seo.title);
    assert.equal(copy.home.seo.description, DEFAULTS.home.seo.description);
    assert.equal(copy.contactHeading, DEFAULTS.contactHeading);
    assert.equal(copy.contactLabel, DEFAULTS.contactLabel);
});

test('the hero button leads to an anchor or a path, and nothing else', () => {
    const target = (scrollHref: unknown) => heroOf({ scrollHref }).scrollHref;

    for (const kept of ['#content', '/data', '/data/sources?x=a%20b']) {
        assert.equal(target(kept), kept);
    }

    for (const refused of [
        '',
        'content',
        '#',
        '//evil.example',
        '/a b',
        // A browser asks for /library, which the hero button may not lead to.
        '/data/../library',
        '/data/%2e%2e/library',
        '/./library',
        '/%6cibrary',
        // Another website opens in a new tab, under a downward arrow.
        'https://data.one.org/report',
        'javascript:alert(1)',
        7,
    ]) {
        assert.equal(target(refused), DEFAULTS.home.hero.scrollHref);
    }
});

const page = (label: string, href: string, header = false) => ({
    label,
    kind: 'page',
    href,
    header,
});

test('the navigation is read as groups of links, and a group or a link that is not whole is left out', () => {
    const { nav } = parseSiteCopy({
        settings: { contactEmail: 'press@one.org' },
        navigation: {
            groups: [
                {
                    _key: 'g1',
                    label: 'Data',
                    header: true,
                    links: [
                        { _key: 'l1', ...page('Sources', '/data/sources', true) },
                        {
                            _key: 'l2',
                            label: 'Report',
                            kind: 'url',
                            href: 'https://data.one.org/r',
                        },
                        { _key: 'l3', label: 'Write to us', kind: 'contact' },
                        page('Another site', '//evil.example'),
                        page('', '/about'),
                        { label: 'No address', kind: 'url' },
                    ],
                },
                {
                    _key: 'g2',
                    label: 'Docs',
                    header: true,
                    docs: true,
                    links: [page('Ignored', '/x')],
                },
                { _key: 'g3', label: 'Empty', links: [] },
                { _key: 'g4', label: '', links: [page('About', '/about')] },
            ],
            headerButtons: [{ _key: 'b1', ...page('Get Data', '/data') }],
            legalLinks: [{ label: 'Broken', kind: 'page', href: 'nowhere' }],
        },
    });

    assert.deepEqual(nav.groups, [
        {
            key: 'g1',
            label: 'Data',
            header: true,
            docs: false,
            links: [
                { key: 'l1', label: 'Sources', href: '/data/sources', header: true },
                { key: 'l2', label: 'Report', href: 'https://data.one.org/r', header: false },
                // A contact link writes to the site's contact address.
                { key: 'l3', label: 'Write to us', href: 'mailto:press@one.org', header: false },
            ],
        },
        // A docs group has no links of its own.
        { key: 'g2', label: 'Docs', header: true, docs: true, links: [] },
    ]);
    assert.deepEqual(nav.buttons, [{ key: 'b1', label: 'Get Data', href: '/data' }]);
    // No legal link was whole, so the defaults stand.
    assert.deepEqual(nav.legal, DEFAULTS.nav.legal);
});

test('the header takes the first two groups it shows a link of, the footer four, and no group leaves the defaults', () => {
    const group = (label: string, entry = page('A page', '/about', true)) => ({
        label,
        header: true,
        links: [entry],
    });
    const { groups } = parseSiteCopy({
        navigation: {
            groups: [
                group('One'),
                // Marked for the header with no link marked for it, or with
                // only the Library, which the header leaves out.
                group('Unmarked', page('A page', '/about')),
                group('Library', page('Library', '/library', true)),
                group('Two'),
                group('Three'),
            ],
        },
    }).nav;

    assert.deepEqual(
        groups.map(({ label, header }) => [label, header]),
        [
            ['One', true],
            ['Unmarked', false],
            ['Library', false],
            ['Two', true],
        ],
    );

    // With no group left, the default groups stand, with their contact link
    // on the address the settings hold.
    const fallback = parseSiteCopy({
        settings: { contactEmail: 'press@one.org' },
        navigation: { groups: [{ label: 'Empty', links: [] }] },
    }).nav.groups;

    assert.deepEqual(
        fallback.map(({ label }) => label),
        DEFAULTS.nav.groups.map(({ label }) => label),
    );
    assert.ok(
        fallback.some(({ links }) => links.some(({ href }) => href === 'mailto:press@one.org')),
    );
});

test('each place a link sits has its own bounds', () => {
    const many = (count: number, label = 'A page') =>
        Array.from({ length: count }, (_, index) => ({
            _key: `k${index}`,
            ...page(label, '/about'),
        }));
    const long = (limit: number) => 'x'.repeat(limit + 1);
    const { nav } = parseSiteCopy({
        navigation: {
            groups: [
                { label: 'Many', links: many(LIMITS.navLinks + 1) },
                { label: long(LIMITS.headerLabel), links: many(1) },
                { label: 'Long link', links: [...many(1), page(long(LIMITS.navLabel), '/about')] },
            ],
            headerButtons: [
                ...many(1, long(LIMITS.headerLabel)),
                ...many(LIMITS.headerButtons + 1),
            ],
            legalLinks: many(LIMITS.legalLinks + 1),
        },
    });

    assert.deepEqual(
        nav.groups.map(({ label, links }) => [label, links.length]),
        [
            ['Many', LIMITS.navLinks],
            // The group with the long label is left out, and so is the link
            // with the long label.
            ['Long link', 1],
        ],
    );
    assert.equal(nav.buttons.length, LIMITS.headerButtons);
    assert.ok(nav.buttons.every(({ label }) => label === 'A page'));
    assert.equal(nav.legal.length, LIMITS.legalLinks);
});

test('an address names a page of the site by its path alone', () => {
    for (const [href, page] of [
        ['/about#team', '/about'],
        ['/data?country=KE', '/data'],
        [`${SITE_ORIGIN}/about?x=1#team`, '/about'],
        ['https://data.one.org/about', null],
        ['mailto:data@one.org', null],
        ['#content', null],
    ] as const) {
        assert.equal(sitePathOf(href), page, href);
    }
});

test('a link to the Library is read in a group and nowhere else', () => {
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

    const library = { _key: 'lib', ...page('Library', '/library?type=chart') };
    const { nav } = parseSiteCopy({
        navigation: {
            groups: [{ label: 'Data', links: [library] }],
            headerButtons: [library, { _key: 'b', ...page('Get Data', '/data') }],
            legalLinks: [library],
        },
    });

    assert.deepEqual(
        nav.groups[0]?.links.map(({ href }) => href),
        ['/library?type=chart'],
    );
    assert.deepEqual(
        nav.buttons.map(({ href }) => href),
        ['/data'],
    );
    assert.deepEqual(nav.legal, DEFAULTS.nav.legal);
});
