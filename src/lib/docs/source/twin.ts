import type { Nodes, RootContent } from 'mdast';
import { remark } from 'remark';
import remarkGfm from 'remark-gfm';

import { addressAsMarkdown, addressLabelOf, tabLabelAsMarkdown } from './blocks.ts';
import { corpusHref } from './href.ts';
import { CLOSE, lineOf, OPEN, TAB } from './remark.ts';

const parser = remark().use(remarkGfm);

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

const decodedUrl = (raw: string): string | undefined => {
    const [paragraph] = parser.parse(`[x](${raw})`).children;
    const [link] = paragraph?.type === 'paragraph' ? paragraph.children : [];

    return link?.type === 'link' ? link.url : undefined;
};

/** A link title follows the destination, so it is never a candidate before it. */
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
 * Rewrites relative links in place, so the rest of the text keeps its bytes. A destination this
 * cannot find in the source stays as written.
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
 * Edits each block in place, so the rest keeps its bytes. Tab lines that form no complete set stay
 * as written, as the page shows them.
 */
export const blocksAsMarkdown = (markdown: string): string => {
    const tree = parser.parse(markdown);
    const edits: Edit[] = [];

    const lineEnd = (offset: number): number => {
        const newline = markdown.indexOf('\n', offset);

        return newline === -1 ? markdown.length : newline + 1;
    };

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
