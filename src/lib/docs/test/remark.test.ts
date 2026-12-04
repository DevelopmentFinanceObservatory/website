/**
 * The remark plugins for the corpus contract's blocks and links, checked on
 * the HTML they produce.
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';

import type { Root } from 'mdast';

import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';

import { corpusHref } from '../source/href.ts';
import {
    remarkAddress,
    remarkAlerts,
    remarkCorpusLinks,
    remarkMermaid,
    remarkTabs,
} from '../source/remark.ts';

const CORPUS = '/corpus';

// remarkCorpusLinks as the corpus loader (source.ts) runs it, on `file` inside
// the corpus directory.
const remarkPageLinks =
    ({ file }: { file: string }) =>
    (tree: Root) =>
        remarkCorpusLinks({ dir: CORPUS })(tree, { path: path.join(CORPUS, file) });

// The corpus plugins (source.ts) over react-markdown, which renders each
// plugin's elements as plain HTML.
const html = (markdown: string, file = 'build/share.md'): string =>
    renderToStaticMarkup(
        createElement(
            Markdown,
            {
                remarkPlugins: [
                    remarkGfm,
                    remarkAlerts,
                    remarkTabs,
                    remarkMermaid,
                    [remarkPageLinks, { file }],
                ],
            },
            markdown,
        ),
    );

test('an alert becomes a callout, and a bold first line its title', () => {
    for (const [markdown, expected] of [
        [
            '> [!WARNING]\n> Old sectors.',
            '<docs-callout data-kind="warning">\n<p>Old sectors.</p>\n</docs-callout>',
        ],
        [
            '> [!NOTE]\n> **Before 2010**\n> Old sectors.',
            '<docs-callout data-kind="note" data-title="Before 2010">\n<p>Old sectors.</p>\n</docs-callout>',
        ],
        [
            '> [!TIP]\n> **Before `2010`**\n>\n> Old sectors.',
            '<docs-callout data-kind="tip" data-title="Before 2010">\n<p>Old sectors.</p>\n</docs-callout>',
        ],
        // A bold run inside the sentence is body text.
        [
            '> [!NOTE]\n> **Old** sectors.',
            '<docs-callout data-kind="note">\n<p><strong>Old</strong> sectors.</p>\n</docs-callout>',
        ],
        ['> [!OTHER]\n> Text.', '<blockquote>\n<p>[!OTHER]\nText.</p>\n</blockquote>'],
    ]) {
        assert.equal(html(markdown), expected, markdown);
    }
});

test('tab lines fold into a tab set, inside a list item too', () => {
    const markdown = [
        '1. Install.',
        '',
        '   :::tabs',
        '',
        '   ::tab{label="uv"}',
        '',
        '   Run uv.',
        '',
        '   ::tab{label="pip"}',
        '',
        '   Run pip.',
        '',
        '   :::',
    ].join('\n');

    assert.match(
        html(markdown),
        /<docs-tabs><docs-tab data-label="uv"><p>Run uv\.<\/p><\/docs-tab><docs-tab data-label="pip"><p>Run pip\.<\/p><\/docs-tab><\/docs-tabs>/,
    );
    // Unclosed: the lines stay as text.
    assert.match(html(':::tabs\n\n::tab{label="uv"}\n\nRun uv.'), /<p>:::tabs<\/p>/);
});

test('a mermaid fence carries its source to the diagram element', () => {
    assert.equal(
        html('```mermaid\ngraph TD; A-->B\n```'),
        '<docs-mermaid data-source="graph TD; A--&gt;B\n"></docs-mermaid>',
    );
});

const addressHtml = (markdown: string): string =>
    renderToStaticMarkup(
        createElement(Markdown, { remarkPlugins: [remarkGfm, remarkAddress] }, markdown),
    );

test('an address fence becomes the address element, and a code fence stays code', () => {
    assert.equal(
        addressHtml('```text\nhttps://developmentfinance.org/mcp\n```'),
        '<docs-address data-address="https://developmentfinance.org/mcp" data-label="Server address"></docs-address>',
    );
    assert.match(addressHtml('```bash\nhttps://developmentfinance.org/mcp\n```'), /^<pre><code/);
});

test('relative links resolve against the page file', () => {
    assert.match(
        html('[a](embed.md#top) [b](../skills/oda-measures.zip) ![c](img/x.png)'),
        /<p><a href="\/docs\/build\/embed#top">a<\/a> <a href="\/docs\/skills\/oda-measures\.zip">b<\/a> <img src="\/docs\/build\/img\/x\.png" alt="c"\/><\/p>/,
    );
});

test('a corpus link becomes its site URL', () => {
    for (const [file, href, expected] of [
        [
            'tools/oda-reader/index.md',
            'getting-started.md',
            '/docs/tools/oda-reader/getting-started',
        ],
        [
            'tools/oda-reader/getting-started.md',
            'index.md#install',
            '/docs/tools/oda-reader#install',
        ],
        ['build/share.md', '../index.md', '/docs'],
        ['index.md', 'build/share.md?x=1', '/docs/build/share?x=1'],
        ['skills/oda-measures/index.md', '../oda-measures.zip', '/docs/skills/oda-measures.zip'],
        // Left as written: site paths, URLs, anchors, and links out of the corpus.
        ['build/share.md', '/data/sources', '/data/sources'],
        ['build/share.md', 'https://example.org/a.md', 'https://example.org/a.md'],
        ['build/share.md', 'mailto:a@example.org', 'mailto:a@example.org'],
        ['build/share.md', '#live', '#live'],
        ['build/share.md', '../../outside.md', '../../outside.md'],
    ]) {
        assert.equal(corpusHref(file!, href!), expected, `${file} ${href}`);
    }
});
