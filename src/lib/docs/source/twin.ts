import type { Nodes } from 'mdast';
import { remark } from 'remark';
import remarkGfm from 'remark-gfm';

import { corpusHref } from './href.ts';

const parser = remark().use(remarkGfm);

/** The twin URL of a page path (`""` is the home page). */
export const twinHref = (pagePath: string): string =>
    pagePath ? `/docs/${pagePath}.md` : '/docs.md';

type Span = { start: number; end: number; angle: boolean };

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

    return edits
        .sort((a, b) => b.start - a.start)
        .reduce(
            (text, edit) => text.slice(0, edit.start) + edit.text + text.slice(edit.end),
            markdown,
        );
};
