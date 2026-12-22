/**
 * `setting.ts` and `loader.ts`: where the copy comes from, the copy a process
 * serves with the CMS off, and its start. The copy itself is tested in copy.test.ts.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';

// Before loader.ts, which loads server-only.
import '../../test/serverModules.ts';

import {
    documentOf,
    documentsOf,
    itemsOf,
    queryUrl,
    readDocument,
    readItem,
    siteCopyOf,
    type Copies,
    type DocumentId,
} from '../content.ts';

import { createCmsCopy } from '../copy.ts';
import { SITE_NAME } from '../../site.ts';
import { cmsConfig, cmsSetting, startingFile } from '../setting.ts';

const { cardHeadline, loadPageCopy, loadSiteCopy, siteCard, startCmsCopy } =
    await import('../loader.ts');

const fileDocuments = documentsOf(
    readFileSync(new URL('fixtures/copy.ndjson', import.meta.url), 'utf8'),
);

const fileCopyOf = <Id extends DocumentId>(id: Id): Copies[Id] => {
    const read = readDocument(id, documentOf(fileDocuments, id));

    assert.ok(read.ok);

    return read.copy;
};

test('with no project id the site serves the copy file it starts from', async () => {
    delete process.env.SANITY_PROJECT_ID;
    delete process.env.CMS_COPY_FILE;

    // Without a project the pages read no draft mode, which throws outside a request.
    assert.deepEqual(await loadPageCopy(), loadSiteCopy());

    assert.deepEqual(
        loadSiteCopy(),
        siteCopyOf({
            homePage: fileCopyOf('homePage'),
            aboutPage: fileCopyOf('aboutPage'),
            aiPolicyPage: fileCopyOf('aiPolicyPage'),
            publicationsPage: fileCopyOf('publicationsPage'),
            studioPage: fileCopyOf('studioPage'),
            dataPage: fileCopyOf('dataPage'),
            sourcesPage: fileCopyOf('sourcesPage'),
            roadmapPage: fileCopyOf('roadmapPage'),
            libraryPage: fileCopyOf('libraryPage'),
            navigation: fileCopyOf('navigation'),
            siteSettings: fileCopyOf('siteSettings'),
            publication: itemsOf(fileDocuments, 'publication').map((document) => {
                const read = readItem('publication', document);

                assert.ok(read.ok);

                return read.copy;
            }),
        }),
    );
});

test('a process with no copy to start from throws at startup', () => {
    const key = Symbol.for('dfo.cms.copy');
    const held: unknown = Reflect.get(globalThis, key);
    const copyFile = process.env.CMS_COPY_FILE;

    Reflect.deleteProperty(globalThis, key);
    process.env.CMS_COPY_FILE = 'missing/copy.ndjson';

    try {
        assert.throws(
            () => startCmsCopy(1),
            (error: Error) => (error.cause as { code?: unknown }).code === 'ENOENT',
        );
    } finally {
        if (copyFile === undefined) {
            delete process.env.CMS_COPY_FILE;
        } else {
            process.env.CMS_COPY_FILE = copyFile;
        }

        Reflect.set(globalThis, key, held);
    }
});

test("a link preview's card is named by the share image's text, else by its page's headline", () => {
    const key = Symbol.for('dfo.cms.copy');
    const held: unknown = Reflect.get(globalThis, key);
    const edit = (
        documents: unknown[],
        id: string,
        fields: (document: Record<string, unknown>) => object,
    ) =>
        (documents as Record<string, unknown>[]).map((document) =>
            document._id === id ? { ...document, ...fields(document) } : document,
        );
    const cardsOn = (documents: unknown[]) => {
        Reflect.set(
            globalThis,
            key,
            createCmsCopy({ documents, startedFrom: 'file', sanity: null }),
        );

        return [siteCard(), siteCard('about'), siteCard('data')].map(({ url, alt }) => ({
            url,
            alt,
        }));
    };

    try {
        const edited = edit(
            edit(fileDocuments, 'homePage', ({ hero }) => ({
                hero: { ...(hero as object), lines: ['Aid and debt', 'in one place'] },
            })),
            'dataPage',
            () => ({ title: 'Find the money' }),
        );

        assert.deepEqual(cardsOn(edited), [
            { url: '/page-card/home', alt: `${SITE_NAME}: Aid and debt in one place` },
            {
                url: '/page-card/about',
                alt: `${SITE_NAME}: A shared platform for development finance data`,
            },
            { url: '/page-card/data', alt: `${SITE_NAME}: Find the money` },
        ]);
        assert.deepEqual(cardHeadline('data'), ['Find the money']);
        assert.equal(cardHeadline('nowhere'), null);
        assert.equal(cardHeadline('constructor'), null);

        // While the Library is closed its card is the home page's, and the
        // alternative text says so.
        const library = () => [siteCard('library').alt, cardHeadline('library')];
        const open = process.env.LIBRARY_ENABLED;

        try {
            delete process.env.LIBRARY_ENABLED;
            assert.deepEqual(library(), [
                `${SITE_NAME}: Aid and debt in one place`,
                ['Aid and debt', 'in one place'],
            ]);
            process.env.LIBRARY_ENABLED = 'true';
            assert.deepEqual(library(), [`${SITE_NAME}: Library`, ['Library']]);
        } finally {
            if (open === undefined) {
                delete process.env.LIBRARY_ENABLED;
            } else {
                process.env.LIBRARY_ENABLED = open;
            }
        }

        const shared = edited.map((document) =>
            document._id === 'siteSettings'
                ? {
                      ...document,
                      shareImage: {
                          _type: 'image',
                          asset: {
                              _ref: 'image-f1d2d2f924e986ac86fdf7b36c94bcdf32beec15-2400x1260-jpg',
                          },
                          alt: 'People at a market',
                      },
                  }
                : document,
        );

        assert.deepEqual(
            cardsOn(shared).map(({ alt }) => alt),
            ['People at a market', 'People at a market', 'People at a market'],
        );
    } finally {
        Reflect.set(globalThis, key, held);
    }
});

test('the CMS is off unless the project id is one Sanity could have issued', () => {
    assert.deepEqual(cmsSetting({ SANITY_PROJECT_ID: 'abc123', CMS_COPY_FILE: 'copy.ndjson' }), {
        sanity: { projectId: 'abc123', dataset: 'production' },
    });
    assert.equal(cmsSetting({ SANITY_PROJECT_ID: 'x.y', CMS_COPY_FILE: 'copy.ndjson' }), null);
    assert.deepEqual(cmsSetting({ CMS_COPY_FILE: 'copy.ndjson' }), { file: 'copy.ndjson' });
    assert.equal(cmsSetting({ CMS_COPY_FILE: ' ' }), null);

    assert.equal(cmsConfig({}), null);
    assert.equal(cmsConfig({ SANITY_PROJECT_ID: ' ' }), null);
    assert.equal(cmsConfig({ SANITY_PROJECT_ID: 'evil.example/x' }), null);
    assert.equal(cmsConfig({ SANITY_PROJECT_ID: 'abc123', SANITY_DATASET: 'a/b' }), null);
    assert.deepEqual(cmsConfig({ SANITY_PROJECT_ID: 'abc123' }), {
        projectId: 'abc123',
        dataset: 'production',
    });

    const url = new URL(queryUrl({ projectId: 'abc123', dataset: 'development' }, '*[0]{a}'));

    assert.equal(url.hostname, 'abc123.api.sanity.io');
    assert.ok(url.pathname.endsWith('/data/query/development'));
    assert.equal(url.searchParams.get('query'), '*[0]{a}');
    assert.equal(url.searchParams.get('perspective'), 'published');
});

test('a build starts from the snapshot, and a server from CMS_COPY_FILE before it unless a project is set', () => {
    const snapshot = path.resolve('.cms-snapshot/copy.ndjson');
    const copyFile = path.resolve('src/lib/cms/test/fixtures/copy.ndjson');

    assert.equal(
        startingFile({ NEXT_PHASE: 'phase-production-build', CMS_COPY_FILE: '/a.ndjson' }),
        snapshot,
    );
    assert.equal(startingFile({ NODE_ENV: 'production', CMS_COPY_FILE: '/a.ndjson' }), '/a.ndjson');
    assert.equal(
        startingFile({
            NODE_ENV: 'production',
            CMS_COPY_FILE: '/a.ndjson',
            SANITY_PROJECT_ID: 'abc123',
        }),
        snapshot,
    );
    assert.equal(startingFile({ NODE_ENV: 'production' }), snapshot);
    assert.equal(startingFile({ NODE_ENV: 'development' }), copyFile);
    assert.equal(startingFile({ CMS_COPY_FILE: ' ' }), copyFile);
});
