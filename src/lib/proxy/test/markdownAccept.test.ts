/**
 * Which `Accept` headers select a docs page's Markdown twin, and which paths
 * have one.
 */
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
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

test('APP_DOCS_ROUTES lists every route beside the corpus in the docs app directory', () => {
    const dir = path.resolve(import.meta.dirname, '../../../app/(site)/docs');
    const routes = readdirSync(dir, { withFileTypes: true })
        .filter((entry) => entry.isDirectory() && !entry.name.startsWith('['))
        .map((entry) => `/docs/${entry.name}`);

    assert.ok(routes.length > 0);
    assert.deepEqual([...APP_DOCS_ROUTES].sort(), routes.sort());
});
