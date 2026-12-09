/**
 * The remark plugins for the corpus contract's blocks and links, checked on
 * the HTML they produce.
 */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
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
    remarkFigure,
    remarkMermaid,
    remarkNotes,
    remarkTabs,
} from '../source/remark.ts';

// A corpus directory holding the figure files the figure tests name.
const CORPUS = mkdtempSync(path.join(tmpdir(), 'remark-corpus-'));
const DRAWING =
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 4 4"><rect id="r" width="4" height="4"/></svg>';

for (const [file, svg] of [
    ['blog/figures/a.svg', DRAWING],
    ['figs/b.svg', DRAWING.replace('0 0 4 4', '0 0 8 8')],
    ['blog/figures/script.svg', '<svg><script>alert(1)</script></svg>'],
]) {
    mkdirSync(path.join(CORPUS, path.dirname(file!)), { recursive: true });
    writeFileSync(path.join(CORPUS, file!), svg!);
}

test.after(() => rmSync(CORPUS, { recursive: true, force: true }));

// remarkCorpusLinks as the corpus loader (source.ts) runs it, on `file` inside
// the corpus directory.
const remarkPageLinks =
    ({ file }: { file: string }) =>
    (tree: Root) =>
        remarkCorpusLinks({ dir: CORPUS })(tree, { path: path.join(CORPUS, file) });

// remarkFigure as the corpus loader runs it, on `file` inside the corpus directory.
const remarkPageFigure =
    ({ file }: { file: string }) =>
    (tree: Root) =>
        remarkFigure({ dir: CORPUS })(tree, { path: path.join(CORPUS, file) });

// remarkNotes as the corpus loader runs it, on `file` inside the corpus directory.
const remarkPageNotes =
    ({ file }: { file: string }) =>
    (tree: Root) =>
        remarkNotes({ dir: CORPUS })(tree, { path: path.join(CORPUS, file) });

// The corpus plugins (source.ts) over react-markdown, which renders each
// plugin's elements as plain HTML.
const fullHtml = (markdown: string, file = 'build/share.md'): string =>
    renderToStaticMarkup(
        createElement(
            Markdown,
            {
                remarkPlugins: [
                    remarkGfm,
                    remarkAlerts,
                    remarkTabs,
                    remarkMermaid,
                    [remarkPageFigure, { file }],
                    [remarkPageNotes, { file }],
                    [remarkPageLinks, { file }],
                ],
            },
            markdown,
        ),
    );

// fullHtml with each drawing's markup shown as `…`, for the tests on the
// figure's structure.
const html = (markdown: string, file = 'build/share.md'): string =>
    fullHtml(markdown, file).replace(/(data-(?:wide|narrow)-svg)="[^"]*"/g, '$1="…"');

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

const FENCE = (extra = '') =>
    `\`\`\`figure\nwide: figures/a.svg\nnarrow: ../figs/b.svg\nalt: One drawing.\n${extra}\`\`\``;

test('a figure fence becomes a figure carrying its two drawings, read against the page', () => {
    assert.equal(
        html(FENCE(), 'blog/essay.md'),
        '<docs-figure data-wide-svg="…" data-narrow-svg="…"></docs-figure>',
    );

    // Two figures on a page: each drawing's ids take a prefix of its own.
    const drawings = [
        ...fullHtml(`${FENCE()}\n\n${FENCE()}`, 'blog/essay.md').matchAll(
            /data-(wide|narrow)-svg="([^"]*)"/g,
        ),
    ].map(([, kind, markup]) => [
        kind,
        markup!
            .replace(/&quot;/g, '"')
            .replace(/&lt;/g, '<')
            .replace(/&gt;/g, '>'),
    ]);
    const drawing = (box: string, prefix: string) =>
        `<svg id="${prefix}-root" class="docs-figure-svg" role="img" aria-label="One drawing." viewBox="${box}"><rect id="${prefix}r" width="4" height="4"></rect></svg>`;

    assert.deepEqual(drawings, [
        ['wide', drawing('0 0 4 4', 'docs-figure-1-wide-')],
        ['narrow', drawing('0 0 8 8', 'docs-figure-1-narrow-')],
        ['wide', drawing('0 0 4 4', 'docs-figure-2-wide-')],
        ['narrow', drawing('0 0 8 8', 'docs-figure-2-narrow-')],
    ]);
});

test('a stepped figure takes the numbered list after it, and a plain one leaves it', () => {
    const list = '\n\n1. One.\n2. Two.';

    assert.equal(
        html(`${FENCE('stepped: true\n')}${list}`, 'blog/essay.md'),
        '<docs-figure data-wide-svg="…" data-narrow-svg="…" data-stepped="true"><ol>\n<li data-step-text="One.">One.</li>\n<li data-step-text="Two.">Two.</li>\n</ol></docs-figure>',
    );
    assert.match(
        html(`${FENCE('stepped: false\n')}${list}`, 'blog/essay.md'),
        /<\/docs-figure>\n<ol>/,
    );
    // A loose list is drawn tight, so no paragraph sits inside a step.
    assert.match(
        html(`${FENCE('stepped: true\n')}\n\n1. One *and* \`a\`.\n\n2. Two.`, 'blog/essay.md'),
        /<ol>\n<li data-step-text="One and a\.">One <em>and<\/em> <code>a<\/code>\.<\/li>\n<li data-step-text="Two\.">Two\.<\/li>\n<\/ol>/,
    );
});

test('a wholly italic paragraph after a figure becomes its caption, and other text stays', () => {
    const caption = '\n\n*Fig. 1. One drawing.*';

    assert.equal(
        html(`${FENCE()}${caption}`, 'blog/essay.md'),
        '<docs-figure data-wide-svg="…" data-narrow-svg="…"><figcaption class="docs-figure-caption">Fig. 1. One drawing.</figcaption></docs-figure>',
    );
    assert.match(
        html(`${FENCE('stepped: true\n')}\n\n1. One.${caption}`, 'blog/essay.md'),
        /<\/ol><figcaption class="docs-figure-caption">Fig\. 1\. One drawing\.<\/figcaption><\/docs-figure>$/,
    );
    assert.match(
        html(`${FENCE()}\n\n*Fig. 1.* One drawing.`, 'blog/essay.md'),
        /<\/docs-figure>\n<p><em>Fig\. 1\.<\/em> One drawing\.<\/p>$/,
    );
});

test('a bracketed phrase before a footnote reference becomes a note, and a bare reference stays a footnote', () => {
    const page = html(
        'Tools that work [across publishers][^a]. Data [^b]\n\n[^a]: [SDMX](https://sdmx.org) does it.\n\n[^b]: Plain.\n',
    );

    assert.match(
        page,
        /Tools that work <docs-note><span data-note-phrase="">across publishers<\/span><span data-note-text=""><a href="https:\/\/sdmx.org">SDMX<\/a> does it.<\/span><\/docs-note>\./,
    );
    assert.match(page, /<li id="user-content-fn-b">/);
    assert.doesNotMatch(page, /user-content-fn-a"/);
});

test('an invalid figure, step, figure file or note is an error that names the page', () => {
    for (const [markdown, reason] of [
        [FENCE().replace('alt: One drawing.\n', ''), /needs "alt"/],
        [FENCE().replace('wide: figures/a.svg\n', ''), /needs "wide"/],
        [FENCE().replace('narrow: ../figs/b.svg\n', ''), /needs "narrow"/],
        [FENCE('size: 3\n'), /unknown key "size"/],
        [FENCE('alt: Again.\n'), /repeats the key "alt"/],
        [FENCE('stepped: yes\n'), /true or false/],
        [FENCE().replace('../figs/b.svg', '../../b.svg'), /leaves the corpus/],
        [FENCE('stepped: true\n'), /needs a numbered list/],
        [`${FENCE('stepped: true\n')}\n\n- A bullet.`, /needs a numbered list/],
        [`${FENCE('stepped: true\n')}\n\n1. One.\n2. Two.\n\n   More.`, /step 2 /],
        [`${FENCE('stepped: true\n')}\n\n1. One.\n   - Sub.`, /step 1 /],
        [`${FENCE('stepped: true\n')}\n\n1. See [this](a.md).`, /step 1 /],
        [`${FENCE('stepped: true\n')}\n\n1. A [note][^n].\n\n[^n]: Text.`, /step 1 /],
        [`${FENCE('stepped: true\n')}\n\n1. A <b>tag</b>.`, /step 1 /],
        [
            FENCE().replace('figures/a.svg', 'figures/none.svg'),
            /blog\/figures\/none\.svg is not in/,
        ],
        [
            FENCE().replace('figures/a.svg', 'figures/script.svg'),
            /blog\/figures\/script\.svg holds/,
        ],
        ['A [phrase][^n].\n\n[^n]: One.\n\n    Two.', /\[\^n\] is one paragraph/],
        ['A [phrase][^n].\n\n[^n]: - A list.', /\[\^n\] is one paragraph/],
    ] as const) {
        assert.throws(
            () => html(markdown, 'blog/essay.md'),
            (error: Error) => {
                assert.match(error.message, /^blog\/essay\.md: /);
                assert.match(error.message, reason);

                return true;
            },
            markdown,
        );
    }
});
