/**
 * Which `Accept` headers select a docs page's Markdown twin, and which paths
 * have one.
 */
import assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import { APP_DOCS_ROUTES, markdownTwinPath, prefersMarkdown } from '../markdownAccept.ts';

test('prefersMarkdown ranks text/markdown over text/html by q-value', () => {
    const rows: [string | null, boolean][] = [
        [null, false],
        ['', false],
        ['*/*', false],
        ['text/*', false],
        ['text/html', false],
        ['text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8', false],
        ['text/markdown', true],
        ['TEXT/Markdown', true],
        ['text/markdown, */*', true],
        ['text/markdown;q=0', false],
        ['text/markdown, text/html;q=0.8', true],
        ['text/html, text/markdown;q=0.8', false],
        ['text/markdown;q=0.5, text/html;q=0.9', false],
        ['text/markdown;q=0.9, text/html;q=0.5', true],
        ['text/markdown;q=0.5, */*;q=0.1', true],
        ['text/markdown;q=0.5, */*;q=0.8', false],
        ['text/markdown, text/html', true],
        ['text/html, text/markdown', false],
        ['text/markdown;q=junk, text/html;q=0.5', false],
    ];

    for (const [header, expected] of rows) {
        assert.equal(prefersMarkdown(header), expected, String(header));
    }
});

test('markdownTwinPath maps docs pages and leaves other paths alone', () => {
    const rows: [string, string | null][] = [
        ['/docs', '/docs.md'],
        ['/docs/build/keys-and-limits', '/docs/build/keys-and-limits.md'],
        ['/docs/build/keys-and-limits.md', null],
        // The site's own route, outside the corpus, has no twin.
        ['/docs/status', null],
        ['/docs/statuses', '/docs/statuses.md'],
        // Corpus pages beside the feed route keep their twins; the feed has none.
        ['/docs/tech-blog', '/docs/tech-blog.md'],
        ['/docs/tech-blog/two-ids-for-every-number', '/docs/tech-blog/two-ids-for-every-number.md'],
        ['/docs/tech-blog/rss.xml', null],
        ['/docs/changelog', '/docs/changelog.md'],
        ['/docs/changelog/rss.xml', null],
        ['/docs/build.zip', null],
        ['/docs/', null],
        ['/docsy', null],
        ['/data', null],
        ['/', null],
        ['/favicon.ico', null],
    ];

    for (const [path, expected] of rows) {
        assert.equal(markdownTwinPath(path), expected, path);
    }
});

// The directories under `dir` that hold a page or route, outside dynamic
// segments, as URL paths under `prefix`. A directory that holds neither only
// groups the routes below it.
const routesUnder = (dir: string, prefix: string): string[] =>
    readdirSync(dir, { withFileTypes: true })
        .filter((entry) => entry.isDirectory() && !entry.name.startsWith('['))
        .flatMap((entry) => {
            const child = path.join(dir, entry.name);
            const url = `${prefix}/${entry.name}`;
            const isRoute = ['page.tsx', 'route.ts'].some((file) =>
                existsSync(path.join(child, file)),
            );

            return isRoute ? [url] : routesUnder(child, url);
        });

test('APP_DOCS_ROUTES lists every route beside the corpus in the docs app directory', () => {
    const routes = routesUnder(
        path.resolve(import.meta.dirname, '../../../app/(site)/docs'),
        '/docs',
    );

    assert.ok(routes.length > 0);
    assert.deepEqual([...APP_DOCS_ROUTES].sort(), routes.sort());
});
