/**
 * The vendored corpus, rewritten into the contract layout, serves every page
 * of the manifest at its path and builds the manifest's nav tree, so the site
 * reads the same docs through the source as it did from the manifest.
 */
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

import '../../test/serverModules.ts';

import type * as PageTree from 'fumadocs-core/page-tree';

const { openDocsCorpus } = await import('@/lib/docs/source/source');
const { writeVendoredCorpus } = await import('@/lib/docs/source/vendored');

const CONTENT = path.resolve(import.meta.dirname, '../../../content/dfo-docs');

type Page = { id: string; path: string; title: string; kind: string; url?: string };
type Nav = { id: string; title: string; kind: string; page_id?: string; children?: Nav[] };

const manifest = JSON.parse(readFileSync(path.join(CONTENT, 'manifest.json'), 'utf8')) as {
    pages: Page[];
    nav: Nav[];
};
const byId = new Map(manifest.pages.map((page) => [page.id, page]));

const dir = mkdtempSync(path.join(tmpdir(), 'dfo-docs-vendored-test-'));

test.after(() => rmSync(dir, { recursive: true, force: true }));

writeVendoredCorpus(CONTENT, dir);

const corpus = await openDocsCorpus(dir);

const docsUrl = (pagePath: string) => (pagePath ? `/docs/${pagePath}` : '/docs');

// A nav entry as a comparable outline: name, link and children.
type Outline = { name: string; url?: string; children?: Outline[] };

const fromManifest = (node: Nav): Outline => {
    if (node.kind === 'group') {
        const index = node.page_id === undefined ? undefined : byId.get(node.page_id);

        return {
            name: node.title,
            ...(index && { url: docsUrl(index.path) }),
            children: (node.children ?? []).map(fromManifest),
        };
    }

    const page = byId.get(node.id);

    return {
        name: node.title,
        url: page?.kind === 'external' ? page.url : page && docsUrl(page.path),
    };
};

const fromTree = (node: PageTree.Node): Outline =>
    node.type === 'folder'
        ? {
              name: String(node.name),
              ...(node.index && { url: node.index.url }),
              children: node.children.map(fromTree),
          }
        : { name: String(node.name), url: node.type === 'page' ? node.url : undefined };

test('every manifest page is a page at its path, with its title', () => {
    assert.equal(corpus.source.getPages().length, manifest.pages.length);

    for (const page of manifest.pages) {
        const found = corpus.source.getPage(page.path ? page.path.split('/') : []);

        assert.equal(found?.data.title, page.title, page.id);
        assert.equal(found.data.frontmatter.id, page.id);
    }
});

test('the nav tree is the manifest nav', () => {
    assert.deepEqual(
        corpus.source.getPageTree().children.map(fromTree),
        manifest.nav.map(fromManifest),
    );
});
