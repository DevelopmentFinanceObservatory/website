import path from 'node:path';

import type { Blockquote, Nodes, Parent, Root, RootContent } from 'mdast';

import { corpusHref } from './href.ts';

/**
 * The remark plugins that read the corpus contract's block syntax (GitHub
 * alerts, `:::tabs` lines, Mermaid fences) and rewrite its relative links.
 * They emit elements named `docs-*`, which the renderer maps to components:
 * `docs-callout` (`data-kind`, and `data-title` when the alert opens with a
 * bold line), `docs-tabs`, `docs-tab` (`data-label`) and `docs-mermaid`
 * (`data-source`).
 */

const ALERT = /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\][ \t]*(?:\n|$)/;

const walk = (node: Nodes, visit: (node: Nodes) => void) => {
    visit(node);

    if ('children' in node) {
        for (const child of node.children) {
            walk(child, visit);
        }
    }
};

const plainText = (node: Nodes): string =>
    node.type === 'text' || node.type === 'inlineCode'
        ? node.value
        : 'children' in node
          ? node.children.map(plainText).join('')
          : '';

/**
 * `> [!WARNING]` as the first line of a block quote: the marker goes, and the
 * quote renders as a `docs-callout` element with the kind. The corpus build
 * writes an admonition's title as a bold line straight after the marker, so a
 * first paragraph that opens with a bold run on a line of its own becomes the
 * callout's title.
 */
export const remarkAlerts = () => (tree: Root) => {
    walk(tree, (node) => {
        if (node.type !== 'blockquote') {
            return;
        }

        const first = node.children[0];
        const text = first?.type === 'paragraph' ? first.children[0] : undefined;
        const match = text?.type === 'text' ? ALERT.exec(text.value) : null;

        if (!first || first.type !== 'paragraph' || text?.type !== 'text' || !match) {
            return;
        }

        text.value = text.value.slice(match[0].length);

        if (!text.value) {
            first.children.shift();

            if (first.children[0]?.type === 'break') {
                first.children.shift();
            }
        }

        let title: string | undefined;
        const lead = first.children[0];
        const after = first.children[1];

        if (
            lead?.type === 'strong' &&
            (after === undefined ||
                after.type === 'break' ||
                (after.type === 'text' && after.value.startsWith('\n')))
        ) {
            title = plainText(lead).trim();
            first.children.shift();

            if (after?.type === 'break') {
                first.children.shift();
            } else if (after?.type === 'text') {
                after.value = after.value.slice(1);
            }
        }

        if (!first.children.length) {
            node.children.shift();
        }

        (node as Blockquote).data = {
            hName: 'docs-callout',
            hProperties: {
                'data-kind': match[1]!.toLowerCase(),
                ...(title ? { 'data-title': title } : {}),
            },
        };
    });
};

const OPEN = /^:::tabs\s*$/;
const CLOSE = /^:::\s*$/;
const TAB = /^::tab\{label="([^"]*)"\}\s*$/;

const lineOf = (node: RootContent | undefined): string =>
    node?.type === 'paragraph' && node.children.length === 1 && node.children[0]?.type === 'text'
        ? node.children[0].value.trim()
        : '';

type TabPanel = Parent & { type: 'docsTab' };

const foldTabs = (children: RootContent[]): void => {
    for (let index = 0; index < children.length; index += 1) {
        if (!OPEN.test(lineOf(children[index]))) {
            continue;
        }

        const panels: TabPanel[] = [];
        let cursor = index + 1;

        while (cursor < children.length && !CLOSE.test(lineOf(children[cursor]))) {
            const label = TAB.exec(lineOf(children[cursor]))?.[1];

            if (label !== undefined) {
                panels.push({
                    type: 'docsTab',
                    data: { hName: 'docs-tab', hProperties: { 'data-label': label } },
                    children: [],
                });
            } else {
                panels.at(-1)?.children.push(children[cursor]!);
            }

            cursor += 1;
        }

        // Unclosed, or nothing labelled: the lines stay as text.
        if (!panels.length || cursor >= children.length) {
            continue;
        }

        // mdast has no tab node; the fold builds one that only `data.hName` names.
        children.splice(index, cursor - index + 1, {
            type: 'docsTabs',
            data: { hName: 'docs-tabs' },
            children: panels,
        } as unknown as RootContent);
    }
};

/** `:::tabs` / `::tab{label="…"}` / `:::` lines, found after parsing (no
 *  remark-directive), folded into `docs-tabs` and `docs-tab` elements at every
 *  level, since tab sets sit inside list items. */
export const remarkTabs = () => (tree: Root) => {
    walk(tree, (node) => {
        if ('children' in node && node.type !== 'paragraph') {
            foldTabs(node.children as RootContent[]);
        }
    });
};

/** A `mermaid` fence becomes a `docs-mermaid` element holding its source, in
 *  place of the code block, ahead of the highlighter. */
export const remarkMermaid = () => (tree: Root) => {
    walk(tree, (node) => {
        if (!('children' in node)) {
            return;
        }

        node.children.forEach((child, index) => {
            if (child.type === 'code' && child.lang === 'mermaid') {
                // mdast has no diagram node; this one is named only by `data.hName`.
                (node.children as RootContent[])[index] = {
                    type: 'docsMermaid',
                    data: {
                        hName: 'docs-mermaid',
                        // As a code block's text, which ends in a newline.
                        hProperties: { 'data-source': `${child.value}\n` },
                    },
                    children: [],
                } as unknown as RootContent;
            }
        });
    });
};

const rewriteLinks = (tree: Root, file: string) => {
    walk(tree, (node) => {
        if (node.type === 'link' || node.type === 'definition' || node.type === 'image') {
            node.url = corpusHref(file, node.url);
        }
    });
};

/** Relative links and images resolved to absolute `/docs` URLs, against the
 *  path of the file being compiled inside the corpus at `dir`. */
export const remarkCorpusLinks =
    ({ dir }: { dir: string }) =>
    (tree: Root, file: { path: string }) =>
        rewriteLinks(tree, path.relative(dir, file.path).split(path.sep).join('/'));

/** The same rewrite for one page's Markdown parsed outside the corpus, given
 *  the page's path in it (such as `tools/oda-reader/index.md`). */
export const remarkPageLinks =
    ({ file }: { file: string }) =>
    (tree: Root) =>
        rewriteLinks(tree, file);
