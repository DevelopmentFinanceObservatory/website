/**
 * `draft.ts`: the copy a page shows in draft mode, read from drafts that carry
 * Sanity's characters, and the path the exit from draft mode returns to.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { stegaClean } from '@sanity/client/stega';

// Before draft.ts, which loads server-only.
import '../../test/serverModules.ts';

import {
    type Copies,
    documentOf,
    documentsOf,
    itemsOf,
    readDocument,
    readItem,
} from '../content.ts';

const { draftClient, draftCopies, marked, perspectiveOf, sitePath } = await import('../draft.ts');

type Doc = Record<string, unknown> & { _id: string };

const FILE = documentsOf(
    readFileSync(new URL('fixtures/copy.ndjson', import.meta.url), 'utf8'),
) as Doc[];

const copyOf = (documents: unknown[]): Copies => {
    const read = <T>(result: { ok: true; copy: T } | { ok: false }): T => {
        assert.ok(result.ok);

        return result.copy;
    };
    const singleton = <Id extends Exclude<keyof Copies, 'publication'>>(id: Id) =>
        read(readDocument(id, documentOf(documents, id)));

    return {
        homePage: singleton('homePage'),
        aboutPage: singleton('aboutPage'),
        aiPolicyPage: singleton('aiPolicyPage'),
        publicationsPage: singleton('publicationsPage'),
        studioPage: singleton('studioPage'),
        dataPage: singleton('dataPage'),
        sourcesPage: singleton('sourcesPage'),
        roadmapPage: singleton('roadmapPage'),
        libraryPage: singleton('libraryPage'),
        navigation: singleton('navigation'),
        siteSettings: singleton('siteSettings'),
        publication: itemsOf(documents, 'publication').map((item) =>
            read(readItem('publication', item)),
        ),
    };
};

const PUBLISHED = copyOf(FILE);

// A run Sanity's stega alphabet removes, different for each text.
const markerOf = (index: number): string => '\u200b'.repeat(4) + '\u200c\u200d'.repeat(index + 2);

/** `value` as Sanity answers it with stega on: a marker after each text,
 *  and none in the `_` fields. */
const withMarkers = <T>(value: T): T => {
    let index = 0;
    const mark = (item: unknown, field = ''): unknown => {
        if (field.startsWith('_')) {
            return item;
        }

        if (typeof item === 'string') {
            return `${item}${markerOf(index++)}`;
        }

        if (Array.isArray(item)) {
            return item.map((entry) => mark(entry));
        }

        return item && typeof item === 'object'
            ? Object.fromEntries(
                  Object.entries(item).map(([key, entry]) => [key, mark(entry, key)]),
              )
            : item;
    };

    return mark(value) as T;
};

const MARKED = withMarkers(FILE);

test('drafts that pass show with the characters on their texts, checked as typed', () => {
    const { copies, refused, unread } = draftCopies(PUBLISHED, MARKED);

    // Every text carries a marker longer than any limit, so a check that
    // counted the markers would refuse every document.
    assert.deepEqual(refused, []);
    assert.equal(unread, false);
    assert.deepEqual(stegaClean(copies), PUBLISHED);

    const [line] = copies.homePage.hero.lines;

    assert.ok(line !== PUBLISHED.homePage.hero.lines[0]);
    assert.equal(stegaClean(line), PUBLISHED.homePage.hero.lines[0]);
    assert.notEqual(copies.navigation.groups[0].label, PUBLISHED.navigation.groups[0].label);

    // The Get Data button opens its own field, though a group link holds its text.
    const [button] = copies.navigation.headerButtons;
    const link = copies.navigation.groups[0]?.links.find(({ href }) => href === button?.href);

    assert.equal(stegaClean(button?.label), stegaClean(link?.label));
    assert.notEqual(button?.label, link?.label);
});

test('addresses, dates, searches, prompts and metadata keep no characters', () => {
    const { copies } = draftCopies(PUBLISHED, MARKED);
    const strings = (value: unknown): string[] =>
        typeof value === 'string'
            ? [value]
            : Array.isArray(value)
              ? value.flatMap(strings)
              : value && typeof value === 'object'
                ? Object.values(value).flatMap(strings)
                : [];
    const unmarked = [
        copies.homePage.seo,
        copies.homePage.hero.scrollHref,
        copies.navigation.groups.map((group) => group.links.map(({ key, href }) => [key, href])),
        copies.aiPolicyPage.updated,
        copies.aiPolicyPage.body.map((block) => block.kind),
        copies.dataPage.suggestions.queries,
        copies.studioPage.prompts,
        copies.studioPage.tabTitle,
        copies.siteSettings.contactEmail,
        copies.publication.map(({ key, date, href }) => [key, date, href]),
    ].flatMap(strings);

    assert.ok(unmarked.length > 20);
    assert.deepEqual(unmarked, stegaClean(unmarked));
});

test('marked leaves a text the reader changed, and a text opens its own field, else the first equal one', () => {
    const document = {
        seo: { description: 'Same' },
        a: `Same${markerOf(1)}`,
        b: [`Same${markerOf(2)}`],
        c: ` Padded ${markerOf(3)}`,
    };

    // A run of a paragraph keeps the spaces around it.
    assert.deepEqual(marked({ x: 'Same', b: ['Same'], y: ' Padded ', z: 'Other' }, document), {
        x: `Same${markerOf(1)}`,
        b: [`Same${markerOf(2)}`],
        y: ` Padded ${markerOf(3)}`,
        z: 'Other',
    });
});

test('a draft that fails shows as published and is named with its field', () => {
    const home = documentOf(MARKED, 'homePage') as Doc;
    const failing = { ...home, hero: { ...(home.hero as object), lines: ['x'.repeat(400)] } };
    const drafts = MARKED.map((document) => (document._id === 'homePage' ? failing : document));
    const check = readDocument('homePage', stegaClean(failing));

    assert.ok(!check.ok);

    const { copies, refused } = draftCopies(PUBLISHED, drafts);

    assert.deepEqual(refused, [{ document: 'homePage', ...check.refusal }]);
    assert.equal(copies.homePage, PUBLISHED.homePage);
    assert.notEqual(copies.aboutPage, PUBLISHED.aboutPage);
});

test('an item that fails keeps its published version, and a new one that fails stays off', () => {
    const [first] = itemsOf(MARKED, 'publication');
    const broken = (document: Doc): Doc => ({ ...document, title: 'x'.repeat(400) });
    const drafts = [
        ...MARKED.map((document) => (document._id === first._id ? broken(document) : document)),
        broken({ ...first, _id: 'publication-new' }),
    ];
    const { copies, refused } = draftCopies(PUBLISHED, drafts);

    assert.deepEqual(
        refused.map(({ document }) => document),
        [first._id, 'publication-new'],
    );
    assert.equal(
        copies.publication.find(({ key }) => key === first._id),
        PUBLISHED.publication.find(({ key }) => key === first._id),
    );
    assert.equal(copies.publication.length, PUBLISHED.publication.length);
});

test('too few items that pass show the published collection', () => {
    const drafts = MARKED.filter((document) => document._type !== 'publication');
    const { copies, refused } = draftCopies(PUBLISHED, drafts);

    assert.equal(copies.publication, PUBLISHED.publication);
    assert.deepEqual(refused, [{ document: 'publication', field: 'document', reason: 'missing' }]);
});

test('drafts need a project and the Viewer token', () => {
    const sanity = { projectId: 'abc123', dataset: 'development' };

    assert.equal(draftClient(sanity, {}), null);
    assert.equal(draftClient(sanity, { SANITY_READ_TOKEN: ' ' }), null);
    assert.equal(draftClient(null, { SANITY_READ_TOKEN: 'token' }), null);
    assert.equal(
        draftClient(sanity, { SANITY_READ_TOKEN: 'token' })?.config().perspective,
        'drafts',
    );
});

test('the preview routes redirect to a path of this site', () => {
    for (const [address, path] of [
        ['https://developmentfinance.org/about?x=1#top', '/about?x=1'],
        ['https://elsewhere.example/data', '/data'],
        ['https://developmentfinance.org//elsewhere.example/a', '/elsewhere.example/a'],
        ['//elsewhere.example/a', '/a'],
        ['javascript:alert(1)', '/'],
        ['mailto:editor@example.org', '/'],
        ['http://[', '/'],
        ['/about?sanity-preview-perspective=drafts', '/about?sanity-preview-perspective=drafts'],
        [null, '/'],
    ] as const) {
        assert.equal(sitePath(address), path);
    }
});

test('the perspective cookie picks drafts, published, or a release stack', () => {
    for (const [value, perspective] of [
        [undefined, 'drafts'],
        ['published', 'published'],
        ['drafts', 'drafts'],
        ['rSpring,drafts', ['rSpring', 'drafts']],
        ['raw', 'drafts'],
        ['rSpring,raw', 'drafts'],
        ['drafts;x', 'drafts'],
        ['', 'drafts'],
    ] as const) {
        assert.deepEqual(perspectiveOf(value), perspective);
    }
});
