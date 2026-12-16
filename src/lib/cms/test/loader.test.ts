/**
 * `setting.ts` and `loader.ts`: where the copy comes from, and the copy a
 * process serves with the CMS off. The copy itself is tested in copy.test.ts.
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
    queryUrl,
    readDocument,
    siteCopyOf,
    type Copies,
    type DocumentId,
} from '../content.ts';

import { cmsConfig, cmsSetting, startingFile } from '../setting.ts';

const { loadSiteCopy } = await import('../loader.ts');

const fileDocuments = documentsOf(
    readFileSync(new URL('fixtures/copy.ndjson', import.meta.url), 'utf8'),
);

const fileCopyOf = <Id extends DocumentId>(id: Id): Copies[Id] => {
    const read = readDocument(id, documentOf(fileDocuments, id));

    assert.ok(read.ok);

    return read.copy;
};

test('with no project id the site serves the copy file it starts from', () => {
    delete process.env.SANITY_PROJECT_ID;
    delete process.env.CMS_COPY_FILE;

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

test('a build starts from the snapshot, and a server from CMS_COPY_FILE before it', () => {
    const snapshot = path.resolve('.cms-snapshot/copy.ndjson');
    const copyFile = path.resolve('src/lib/cms/test/fixtures/copy.ndjson');

    assert.equal(
        startingFile({ NEXT_PHASE: 'phase-production-build', CMS_COPY_FILE: '/a.ndjson' }),
        snapshot,
    );
    assert.equal(startingFile({ NODE_ENV: 'production', CMS_COPY_FILE: '/a.ndjson' }), '/a.ndjson');
    assert.equal(startingFile({ NODE_ENV: 'production' }), snapshot);
    assert.equal(startingFile({ NODE_ENV: 'development' }), copyFile);
    assert.equal(startingFile({ CMS_COPY_FILE: ' ' }), copyFile);
});
