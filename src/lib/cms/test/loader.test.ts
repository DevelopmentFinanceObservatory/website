/**
 * `loader.ts`: which Sanity project and dataset the copy is read from, and the
 * copy a process serves with the CMS off. The copy itself is tested in
 * copy.test.ts.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

// Before loader.ts, which loads server-only.
import '../../test/serverModules.ts';

import {
    documentOf,
    documentsOf,
    queryUrl,
    readDocument,
    siteCopyOf,
    type Copies,
    type DocumentId,
} from '../content.ts';

const { cmsConfig, loadSiteCopy } = await import('../loader.ts');

const fileDocuments = documentsOf(
    readFileSync(new URL('fixtures/copy.ndjson', import.meta.url), 'utf8'),
);

const fileCopyOf = <Id extends DocumentId>(id: Id): Copies[Id] => {
    const read = readDocument(id, documentOf(fileDocuments, id));

    assert.ok(read.ok);

    return read.copy;
};

test('with no project id the site serves the copy file', () => {
    delete process.env.SANITY_PROJECT_ID;

    assert.deepEqual(
        loadSiteCopy(),
        siteCopyOf({
            homePage: fileCopyOf('homePage'),
            navigation: fileCopyOf('navigation'),
            siteSettings: fileCopyOf('siteSettings'),
        }),
    );
});

test('the CMS is off unless the project id is one Sanity could have issued', () => {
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
