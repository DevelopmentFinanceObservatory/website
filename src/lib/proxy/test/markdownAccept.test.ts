/**
 * Which `Accept` headers select a docs page's Markdown twin, and which paths
 * have one.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { markdownTwinPath, prefersMarkdown } from '../markdownAccept.ts';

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
        ['/docs/build/api-keys', '/docs/build/api-keys.md'],
        ['/docs/build/api-keys.md', null],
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
