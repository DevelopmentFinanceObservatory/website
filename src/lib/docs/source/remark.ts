import { readFileSync, statSync } from 'node:fs';
import path from 'node:path';

import type {
    Blockquote,
    Data,
    FootnoteDefinition,
    List,
    Node,
    Nodes,
    Parent,
    Root,
    RootContent,
} from 'mdast';

import { addressLabelOf } from './blocks.ts';
import { corpusHref } from './href.ts';
import { FIGURE_SVG_MAX_BYTES, sanitiseSvg } from './svg.ts';

export type DocsAddressNode = Node & {
    type: 'docsAddress';
    data: Data & {
        hName: 'docs-address';
        hProperties: { 'data-address': string; 'data-label': string };
    };
};

declare module 'mdast' {
    // Declaration merging is how mdast admits a node type of its own.
    interface RootContentMap {
        docsAddress: DocsAddressNode;
    }
}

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
 * The corpus build writes an admonition's title as a bold line straight after the `[!WARNING]`
 * marker, so a first paragraph that opens with a bold run on a line of its own becomes the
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

export const OPEN = /^:::tabs\s*$/;
export const CLOSE = /^:::\s*$/;
export const TAB = /^::tab\{label="([^"]*)"\}\s*$/;

export const lineOf = (node: RootContent | undefined): string =>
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

        if (!panels.length || cursor >= children.length) {
            continue;
        }

        // mdast has no tab node, so this one is named only by `data.hName`.
        children.splice(index, cursor - index + 1, {
            type: 'docsTabs',
            data: { hName: 'docs-tabs' },
            children: panels,
        } as unknown as RootContent);
    }
};

/** Found after parsing at every level, since tab sets sit inside list items. */
export const remarkTabs = () => (tree: Root) => {
    walk(tree, (node) => {
        if ('children' in node && node.type !== 'paragraph') {
            foldTabs(node.children as RootContent[]);
        }
    });
};

export const remarkMermaid = () => (tree: Root) => {
    walk(tree, (node) => {
        if (!('children' in node)) {
            return;
        }

        node.children.forEach((child, index) => {
            if (child.type === 'code' && child.lang === 'mermaid') {
                (node.children as RootContent[])[index] = {
                    type: 'docsMermaid',
                    data: {
                        hName: 'docs-mermaid',
                        hProperties: { 'data-source': `${child.value}\n` },
                    },
                    children: [],
                } as unknown as RootContent;
            }
        });
    });
};

const FIGURE_KEYS = ['wide', 'narrow', 'alt', 'stepped'] as const;

const readFigureFence = (value: string, file: string) => {
    const fields = new Map<string, string>();

    for (const line of value.split('\n')) {
        if (!line.trim()) {
            continue;
        }

        const colon = line.indexOf(':');
        const key = colon === -1 ? line.trim() : line.slice(0, colon).trim();
        const text = colon === -1 ? '' : line.slice(colon + 1).trim();

        if (!(FIGURE_KEYS as readonly string[]).includes(key)) {
            throw new Error(`${file}: a figure fence has the unknown key "${key}"`);
        }

        if (fields.has(key)) {
            throw new Error(`${file}: a figure fence repeats the key "${key}"`);
        }

        fields.set(key, text);
    }

    for (const key of ['wide', 'narrow', 'alt']) {
        if (!fields.get(key)) {
            throw new Error(`${file}: a figure fence needs "${key}"`);
        }
    }

    const stepped = fields.get('stepped');

    if (stepped !== undefined && stepped !== 'true' && stepped !== 'false') {
        throw new Error(`${file}: a figure fence's "stepped" is true or false`);
    }

    const resolve = (key: 'wide' | 'narrow'): string => {
        const resolved = path.posix.normalize(
            path.posix.join(path.posix.dirname(file), fields.get(key)!),
        );

        if (resolved.startsWith('..') || path.posix.isAbsolute(resolved)) {
            throw new Error(`${file}: the figure's "${key}" path leaves the corpus`);
        }

        return resolved;
    };

    return {
        wide: resolve('wide'),
        narrow: resolve('narrow'),
        alt: fields.get('alt')!,
        stepped: stepped === 'true',
    };
};

// A step's sentence sits beside a button that already speaks it, so it has nothing a reader could
// focus or follow.
const STEP_PHRASING = new Set(['text', 'emphasis', 'strong', 'delete', 'inlineCode']);

const isStepPhrasing = (node: Nodes): boolean =>
    STEP_PHRASING.has(node.type) &&
    (!('children' in node) || node.children.every((child) => isStepPhrasing(child)));

const readSteps = (list: List, page: string): void => {
    list.spread = false;

    list.children.forEach((item, index) => {
        const paragraph = item.children[0];

        if (
            item.children.length !== 1 ||
            paragraph?.type !== 'paragraph' ||
            !paragraph.children.every((child) => isStepPhrasing(child))
        ) {
            throw new Error(
                `${page}: step ${index + 1} of a stepped figure is one paragraph of text, without links, images, notes or HTML`,
            );
        }

        item.spread = false;
        item.data = {
            ...item.data,
            hProperties: { 'data-step-text': plainText(paragraph).replace(/\s+/g, ' ').trim() },
        };
    });
};

const readFigureSvg = (
    dir: string,
    page: string,
    name: string,
    idPrefix: string,
    alt: string,
): string => {
    const file = path.join(dir, ...name.split('/'));
    const size = statSync(file, { throwIfNoEntry: false });

    if (!size?.isFile()) {
        throw new Error(`${page}: the figure file ${name} is not in the corpus`);
    }

    if (size.size > FIGURE_SVG_MAX_BYTES) {
        throw new Error(
            `${page}: the figure file ${name} is larger than ${FIGURE_SVG_MAX_BYTES} bytes`,
        );
    }

    try {
        return sanitiseSvg({
            name,
            svg: readFileSync(file, 'utf8'),
            idPrefix,
            className: 'docs-figure-svg',
            alt,
        });
    } catch (error) {
        throw new Error(`${page}: ${error instanceof Error ? error.message : String(error)}`, {
            cause: error,
        });
    }
};

/** A `figure` fence has `wide`, `narrow`, `alt` and optional `stepped` lines. With `stepped:
 *  true` the ordered list right after the fence becomes its steps. A wholly italic paragraph
 *  after the fence or its steps becomes its `figcaption`. An invalid fence, step or file throws
 *  an error that names the page. */
export const remarkFigure =
    ({ dir }: { dir: string }) =>
    (tree: Root, file: { path: string }) => {
        const page = path.relative(dir, file.path).split(path.sep).join('/');
        let figures = 0;

        walk(tree, (node) => {
            if (!('children' in node)) {
                return;
            }

            const children = node.children as RootContent[];

            for (let index = 0; index < children.length; index += 1) {
                const child = children[index]!;

                if (child.type !== 'code' || child.lang !== 'figure') {
                    continue;
                }

                const { wide, narrow, alt, stepped } = readFigureFence(child.value, page);
                const list = children[index + 1];

                if (stepped && (list?.type !== 'list' || !list.ordered)) {
                    throw new Error(`${page}: a stepped figure needs a numbered list after it`);
                }

                if (stepped) {
                    readSteps(list as List, page);
                }

                figures += 1;

                const wideSvg = readFigureSvg(dir, page, wide, `docs-figure-${figures}-wide-`, alt);
                const narrowSvg = readFigureSvg(
                    dir,
                    page,
                    narrow,
                    `docs-figure-${figures}-narrow-`,
                    alt,
                );
                const next = children[index + (stepped ? 2 : 1)];
                const emphasis =
                    next?.type === 'paragraph' &&
                    next.children.length === 1 &&
                    next.children[0]!.type === 'emphasis'
                        ? next.children[0]
                        : undefined;
                const caption = emphasis && {
                    type: 'paragraph',
                    data: {
                        hName: 'figcaption',
                        hProperties: { className: 'docs-figure-caption' },
                    },
                    children: emphasis.children,
                };

                children.splice(index, (stepped ? 2 : 1) + (caption ? 1 : 0), {
                    type: 'docsFigure',
                    data: {
                        hName: 'docs-figure',
                        hProperties: {
                            'data-wide-svg': wideSvg,
                            'data-narrow-svg': narrowSvg,
                            ...(stepped ? { 'data-stepped': 'true' } : {}),
                        },
                    },
                    children: [...(stepped ? [list!] : []), ...(caption ? [caption] : [])],
                } as unknown as RootContent);
            }
        });
    };

/** Must run ahead of the highlighter. */
export const remarkAddress = () => (tree: Root) => {
    walk(tree, (node) => {
        if (!('children' in node)) {
            return;
        }

        node.children.forEach((child, index) => {
            const label =
                child.type === 'code' ? addressLabelOf(child.lang, child.value) : undefined;

            if (child.type === 'code' && label) {
                const address: DocsAddressNode = {
                    type: 'docsAddress',
                    data: {
                        hName: 'docs-address',
                        hProperties: { 'data-address': child.value.trim(), 'data-label': label },
                    },
                };

                (node.children as RootContent[])[index] = address;
            }
        });
    });
};

// A bracketed phrase straight before a footnote reference: `[across publishers][^note]`.
const NOTE_PHRASE = /\[([^[\]]+)\]$/;

/**
 * `[phrase][^name]` shows its footnote on hover or focus. A note's footnote is one paragraph, since
 * the note sits inside a sentence, and any other throws an error naming the page.
 */
export const remarkNotes =
    ({ dir }: { dir: string }) =>
    (tree: Root, file: { path: string }) => {
        const page = path.relative(dir, file.path).split(path.sep).join('/');
        const definitions = new Map<string, FootnoteDefinition>();
        const plainRefs = new Set<string>();

        for (const child of tree.children) {
            if (child.type === 'footnoteDefinition') {
                definitions.set(child.identifier, child);
            }
        }

        const used = new Set<string>();

        walk(tree, (node) => {
            if (!('children' in node)) {
                return;
            }

            const children = node.children as RootContent[];

            for (let index = 0; index < children.length; index++) {
                const ref = children[index]!;

                if (ref.type !== 'footnoteReference') {
                    continue;
                }

                const before = children[index - 1];
                const phrase = before?.type === 'text' ? NOTE_PHRASE.exec(before.value) : null;
                const definition = definitions.get(ref.identifier);

                if (!phrase || !definition || before?.type !== 'text') {
                    plainRefs.add(ref.identifier);
                    continue;
                }

                const [paragraph, ...rest] = definition.children;

                if (paragraph?.type !== 'paragraph' || rest.length) {
                    throw new Error(
                        `${page}: the note [^${ref.label ?? ref.identifier}] is one paragraph`,
                    );
                }

                before.value = before.value.slice(0, phrase.index);
                used.add(ref.identifier);
                children[index] = {
                    type: 'paragraph',
                    data: { hName: 'docs-note' },
                    children: [
                        {
                            type: 'emphasis',
                            data: { hName: 'span', hProperties: { 'data-note-phrase': '' } },
                            children: [{ type: 'text', value: phrase[1]! }],
                        },
                        {
                            type: 'emphasis',
                            data: { hName: 'span', hProperties: { 'data-note-text': '' } },
                            children: paragraph.children,
                        },
                    ],
                } as unknown as RootContent;
            }
        });

        tree.children = tree.children.filter(
            (child) =>
                child.type !== 'footnoteDefinition' ||
                !used.has(child.identifier) ||
                plainRefs.has(child.identifier),
        );
    };

const rewriteLinks = (tree: Root, file: string) => {
    walk(tree, (node) => {
        if (node.type === 'link' || node.type === 'definition' || node.type === 'image') {
            node.url = corpusHref(file, node.url);
        }
    });
};

export const remarkCorpusLinks =
    ({ dir }: { dir: string }) =>
    (tree: Root, file: { path: string }) =>
        rewriteLinks(tree, path.relative(dir, file.path).split(path.sep).join('/'));
