import type { Nodes } from 'mdast';
import { remark } from 'remark';
import remarkGfm from 'remark-gfm';

import { corpusHref } from './href.ts';

const parser = remark().use(remarkGfm);

/**
 * A page's Markdown as written, with every relative link and image rewritten
 * to its absolute `/docs` URL in place: the rest of the text keeps its bytes.
 * `file` is the page's path in the corpus.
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
            // The destination is the last occurrence of the URL as written.
            const at = source.lastIndexOf(node.url);

            if (href !== node.url && at !== -1) {
                edits.push({ start: start + at, end: start + at + node.url.length, text: href });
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
