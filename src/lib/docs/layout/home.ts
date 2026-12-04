import type { PhrasingContent, RootContent } from 'mdast';
import { remark } from 'remark';

import { docsHref } from '../href.ts';
import { corpusHref } from '../source/href.ts';
import type { DocsHomeBlock } from '../source/source.ts';

/**
 * The docs home, organised by what a reader came to do: jobs for people, one
 * group for machines, and the pages that set up the MCP server. The heading,
 * the jobs, the Connect panel's text and every page list come from the `home`
 * block in the corpus home's front matter (DocsHomeBlock); the machine
 * entries stay here, since their addresses are site routes. Each link takes
 * its title and note from its page, so a renamed page shows its new title and
 * a missing page drops out of the home (resolveDocsHome) with a
 * `docs_home_pages_missing` warning.
 */

/** An entry for machines: the address a client calls, and either the corpus
 *  page that documents it (`path`) or the site URL that serves it (`href`). */
export type DocsHomeMachine = { title: string; address: string } & (
    { path: string } | { href: string; note: string }
);

export const DOCS_HOME_MACHINES: DocsHomeMachine[] = [
    { title: 'MCP server', address: '/mcp', path: 'reference/mcp' },
    {
        title: 'llms.txt',
        address: '/llms.txt',
        href: '/llms.txt',
        note: 'Every docs page, listed for a model to read.',
    },
    {
        title: 'Markdown twins',
        address: '/docs/<page>.md',
        href: '/docs.md',
        note: 'Any docs page as Markdown, at its address plus .md.',
    },
    {
        title: 'OpenAPI',
        address: '/openapi.json',
        href: '/openapi.json',
        note: 'The public API as an OpenAPI document.',
    },
    { title: 'Skills', address: '/docs/skills/<skill>.zip', path: 'start/add-skills' },
];

export type DocsHomeLink = { title: string; href: string; note: string };

export type DocsHome = {
    heading: string;
    jobs: { name: string; title: string; lede: string; links: DocsHomeLink[] }[];
    machines: (DocsHomeLink & { address: string })[];
    connect: { title: string; text: string; links: DocsHomeLink[] };
    /** The home's paths the corpus holds no page for, in the home's order. */
    missing: string[];
};

/** What resolveDocsHome reads of a corpus (DocsCorpus has it): each page's
 *  title and description, and the corpus home's `home` block, by slugs. */
export type DocsHomeSource = {
    source: {
        getPage: (slugs: string[]) =>
            | {
                  data: {
                      title: string;
                      description?: string | undefined;
                      frontmatter: { home?: DocsHomeBlock | undefined };
                  };
              }
            | undefined;
    };
};

/** The home's links in `corpus`, each titled and described by its page. A
 *  path the corpus lacks drops out and is listed in `missing`. Null when the
 *  corpus home has no `home` block. */
export const resolveDocsHome = (corpus: DocsHomeSource): DocsHome | null => {
    const block = corpus.source.getPage([])?.data.frontmatter.home;

    if (!block) {
        return null;
    }

    const missing = new Set<string>();

    const link = (path: string): DocsHomeLink | undefined => {
        const page = corpus.source.getPage(path.split('/'));

        if (!page) {
            missing.add(path);

            return undefined;
        }

        return { title: page.data.title, href: docsHref(path), note: page.data.description ?? '' };
    };

    const links = (paths: string[]): DocsHomeLink[] =>
        paths.map(link).filter((found): found is DocsHomeLink => found !== undefined);

    const jobs = block.jobs.map(({ pages, ...job }) => ({ ...job, links: links(pages) }));
    const machines = DOCS_HOME_MACHINES.flatMap((entry) => {
        if (!('path' in entry)) {
            return [entry];
        }

        const found = link(entry.path);

        return found ? [{ ...found, title: entry.title, address: entry.address }] : [];
    });
    const connect = {
        title: block.connect.title,
        text: block.connect.text,
        links: links(block.connect.pages),
    };

    return { heading: block.heading, jobs, machines, connect, missing: [...missing] };
};

// The corpus versions whose missing home pages are logged: the home renders
// per request, and each version logs once.
const loggedVersions = new Set<string>();

/** Logs one `docs_home_pages_missing` line for `version` when `missing` is
 *  not empty, the first time only. */
export const logDocsHomeMissing = (version: string, missing: string[]): void => {
    if (missing.length === 0 || loggedVersions.has(version)) {
        return;
    }

    loggedVersions.add(version);
    console.warn(
        JSON.stringify({
            severity: 'WARNING',
            message: 'docs_home_pages_missing',
            pages: missing,
            version,
        }),
    );
};

/** One run of the home's lede: plain text, or the text of a link. */
export type DocsLedePart = { text: string; href?: string };

const textOf = (node: RootContent | PhrasingContent): string => {
    if ('value' in node && typeof node.value === 'string') {
        return node.value;
    }

    return 'children' in node ? node.children.map(textOf).join('') : '';
};

// A full stop, question or exclamation mark followed by a space and a capital
// letter ends a sentence. An abbreviation before a capital ("the U.S.
// Treasury") also ends one, and an end just before a link or emphasis is
// not counted; the corpus home's opening has neither.
const SENTENCE_END = /[.!?](?=\s+[A-Z])/g;

/**
 * The opening of the corpus home's first paragraph, cut after `sentences`
 * sentences, as text and links. `file` is the page's corpus path, against
 * which relative links resolve (corpusHref). Formatting inside the paragraph
 * reads as plain text. A page with no paragraph gives an empty lede.
 */
export const docsHomeLede = (file: string, markdown: string, sentences = 2): DocsLedePart[] => {
    const first = remark()
        .parse(markdown)
        .children.find((node) => node.type === 'paragraph');

    if (!first) {
        return [];
    }

    const parts: DocsLedePart[] = [];
    let ended = 0;

    for (const node of first.children) {
        if (node.type === 'link') {
            parts.push({ text: textOf(node), href: corpusHref(file, node.url) });
            continue;
        }

        const text = textOf(node);
        let cut: number | undefined;

        for (const match of text.matchAll(SENTENCE_END)) {
            ended += 1;

            if (ended === sentences) {
                cut = match.index + 1;
                break;
            }
        }

        parts.push({ text: cut === undefined ? text : text.slice(0, cut) });

        if (cut !== undefined) {
            break;
        }
    }

    return parts.filter((part) => part.text !== '');
};
