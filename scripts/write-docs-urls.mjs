// Writes src/lib/docs/test/fixtures/urls.json: every docs URL the site answers
// from the vendored dfo-docs manifest (src/content/dfo-docs/manifest.json) and
// next.config.ts. src/lib/docs/test/urls.test.ts checks that each still
// answers as listed, so the file is the record of the docs URLs to keep.
//
//   node scripts/write-docs-urls.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { loadNextRoutes } from '../src/lib/docs/test/nextRoutes.ts';

const ROOT = path.resolve(import.meta.dirname, '..');
const MANIFEST = path.join(ROOT, 'src/content/dfo-docs/manifest.json');
const OUT = path.join(ROOT, 'src/lib/docs/test/fixtures/urls.json');

const manifest = JSON.parse(readFileSync(MANIFEST, 'utf8'));

const docsUrl = (pagePath) => (pagePath ? `/docs/${pagePath}` : '/docs');
const byText = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

const pages = manifest.pages.map((page) => docsUrl(page.path)).sort(byText);
const twins = manifest.pages
    .filter((page) => page.corpus_path)
    .map((page) => `${docsUrl(page.path)}.md`)
    .sort(byText);
const files = manifest.pages
    .filter((page) => page.bundle_path)
    .map((page) => `${docsUrl(page.path)}.zip`)
    .sort(byText);

const manifestRedirects = (manifest.redirects ?? []).map(({ from, to }) => ({
    from: docsUrl(from),
    to: docsUrl(to),
}));

// A redirect with a parameter stands for many URLs, which a list cannot hold.
const configRedirects = (await loadNextRoutes()).redirects
    .filter((route) => !route.internal && /^\/docs(?:[/.]|$)/.test(route.source))
    .map((route) => {
        if (/[:*(]/.test(route.source)) {
            throw new Error(`write-docs-urls: list the URLs ${route.source} covers by hand`);
        }

        return { from: route.source, to: route.destination };
    });

const redirects = [...manifestRedirects, ...configRedirects].sort((a, b) => byText(a.from, b.from));

writeFileSync(OUT, `${JSON.stringify({ pages, twins, files, redirects }, null, 4)}\n`);

console.log(
    `${path.relative(ROOT, OUT)}: ${pages.length} pages, ${twins.length} twins, ${files.length} files, ${redirects.length} redirects`,
);
