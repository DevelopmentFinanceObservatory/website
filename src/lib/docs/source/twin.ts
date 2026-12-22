import type { Nodes, RootContent } from 'mdast';
import { remark } from 'remark';
import remarkGfm from 'remark-gfm';

import { addressAsMarkdown, addressLabelOf, tabLabelAsMarkdown } from './blocks.ts';
import { corpusHref } from './href.ts';
import { CLOSE, lineOf, OPEN, TAB } from './remark.ts';

const parser = remark().use(remarkGfm);

/** The twin URL of a page path (`""` is the home page). */
export const twinHref = (pagePath: string): string =>
    pagePath ? `/docs/${pagePath}.md` : '/docs.md';

type Span = { start: number; end: number; angle: boolean };

type Edit = { start: number; end: number; text: string };

const applyEdits = (markdown: string, edits: Edit[]): string =>
    edits
        .sort((a, b) => b.start - a.start)
        .reduce(
            (text, edit) => text.slice(0, edit.start) + edit.text + text.slice(edit.end),
            markdown,
        );

/**
 * The link destination as written from `at` in `text`, after the `(` of an
 * inline link or the `:` of a definition, following CommonMark: optional
 * whitespace, then `<…>` or a run of non-space characters whose unescaped
 * parentheses balance.
 */
const destinationAt = (text: string, at: number): Span | undefined => {
    let i = at;

    while (i < text.length && /[ \t\n]/.test(text[i] ?? '')) {
        i += 1;
    }

    const start = i;

    if (text[i] === '<') {
        for (i += 1; i < text.length; i += 1) {
            if (text[i] === '\\') {
                i += 1;
            } else if (text[i] === '>') {
                return { start, end: i + 1, angle: true };
            } else if (text[i] === '<' || text[i] === '\n') {
                return undefined;
            }
        }

        return undefined;
    }

    let depth = 0;

    for (; i < text.length; i += 1) {
        const char = text[i] ?? '';

        if (char === '\\' && i + 1 < text.length) {
            i += 1;
        } else if (/[\s\u0000-\u001f]/.test(char)) {
            break;
        } else if (char === '(') {
            depth += 1;
        } else if (char === ')') {
            if (depth === 0) {
                break;
            }

            depth -= 1;
        }
    }

    return i > start ? { start, end: i, angle: false } : undefined;
};

/** The URL a destination written as `raw` decodes to, by parsing it. */
const decodedUrl = (raw: string): string | undefined => {
    const [paragraph] = parser.parse(`[x](${raw})`).children;
    const [link] = paragraph?.type === 'paragraph' ? paragraph.children : [];

    return link?.type === 'link' ? link.url : undefined;
};

/**
 * Where the destination of a link, image or definition sits in its source
 * `text`, which starts at the node. The candidates are each `](` (or `]:` for
 * a definition) from `from` on; the first whose destination decodes to `url`
 * wins. A link title, which follows the destination, is never a candidate
 * before it. Undefined when none matches.
 */
const locateDestination = (
    text: string,
    from: number,
    marker: string,
    url: string,
): Span | undefined => {
    for (let at = text.indexOf(marker, from); at !== -1; at = text.indexOf(marker, at + 1)) {
        const span = destinationAt(text, at + marker.length);

        if (span && decodedUrl(text.slice(span.start, span.end)) === url) {
            return span;
        }
    }

    return undefined;
};

/**
 * A page's Markdown as written, with every relative link and image rewritten
 * to its absolute `/docs` URL in place: the rest of the text keeps its bytes.
 * A destination this cannot find in the source stays as written. `file` is
 * the page's path in the corpus.
 */
export const rewriteTwinLinks = (file: string, markdown: string): string => {
    const tree = parser.parse(markdown);
    const edits: { start: number; end: number; text: string }[] = [];

    const visit = (node: Nodes) => {
        if (
            (node.type === 'link' || node.type === 'definition' || node.type === 'image') &&
            node.position?.start.offset !== undefined &&
            node.position.end.offset !== undefined
        ) {
            const href = corpusHref(file, node.url);
            const start = node.position.start.offset;
            const source = markdown.slice(start, node.position.end.offset);
            // A link's text can hold an image with its own `](`, so the search
            // starts after the last child.
            const last = node.type === 'link' ? node.children.at(-1) : undefined;
            const from = (last?.position?.end.offset ?? start) - start;
            const span =
                href === node.url
                    ? undefined
                    : locateDestination(
                          source,
                          from,
                          node.type === 'definition' ? ']:' : '](',
                          node.url,
                      );

            if (span) {
                edits.push({
                    start: start + span.start,
                    end: start + span.end,
                    text: span.angle ? `<${href}>` : href,
                });
            }
        }

        if ('children' in node) {
            node.children.forEach(visit);
        }
    };

    visit(tree);

    return applyEdits(markdown, edits);
};

/**
 * A page's Markdown with each block the page draws (blocks.ts) in its plain
 * Markdown form, edited in place so the rest keeps its bytes: a tab set's
 * `:::tabs` and `:::` lines go, each `::tab{label="…"}` line becomes its label
 * in bold, and an address fence becomes its labelled line. Tab lines that
 * form no complete set stay as written, as the page shows them.
 */
export const blocksAsMarkdown = (markdown: string): string => {
    const tree = parser.parse(markdown);
    const edits: Edit[] = [];

    const lineEnd = (offset: number): number => {
        const newline = markdown.indexOf('\n', offset);

        return newline === -1 ? markdown.length : newline + 1;
    };

    // The node's whole line, and the blank line after it.
    const dropLine = (node: RootContent) => {
        const start = markdown.lastIndexOf('\n', node.position!.start.offset! - 1) + 1;
        let end = lineEnd(node.position!.end.offset!);
        const next = lineEnd(end);

        if (end < markdown.length && markdown.slice(end, next).trim() === '') {
            end = next;
        }

        edits.push({ start, end, text: '' });
    };

    const replace = (node: RootContent, text: string) => {
        edits.push({ start: node.position!.start.offset!, end: node.position!.end.offset!, text });
    };

    const foldTabLines = (children: RootContent[]) => {
        for (let index = 0; index < children.length; index += 1) {
            if (!OPEN.test(lineOf(children[index]))) {
                continue;
            }

            const labels: [RootContent, string][] = [];
            let cursor = index + 1;

            while (cursor < children.length && !CLOSE.test(lineOf(children[cursor]))) {
                const label = TAB.exec(lineOf(children[cursor]))?.[1];

                if (label !== undefined) {
                    labels.push([children[cursor]!, label]);
                }

                cursor += 1;
            }

            if (!labels.length || cursor >= children.length) {
                continue;
            }

            dropLine(children[index]!);
            labels.forEach(([node, label]) => replace(node, tabLabelAsMarkdown(label)));
            dropLine(children[cursor]!);
            index = cursor;
        }
    };

    const visit = (node: Nodes) => {
        if (node.type === 'code' && node.position) {
            const label = addressLabelOf(node.lang, node.value);

            if (label) {
                replace(node, addressAsMarkdown(node.value.trim(), label));
            }
        }

        if ('children' in node) {
            if (node.type !== 'paragraph') {
                foldTabLines(node.children as RootContent[]);
            }

            node.children.forEach(visit);
        }
    };

    visit(tree);

    return applyEdits(markdown, edits);
};
