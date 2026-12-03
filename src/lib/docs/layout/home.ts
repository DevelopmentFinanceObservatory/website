import type { PhrasingContent, RootContent } from 'mdast';
import { remark } from 'remark';

import { docsHref } from '../href.ts';
import { corpusHref } from '../source/href.ts';

/**
 * The docs home, organised by what a reader came to do: three jobs for
 * people, one group for machines, and the pages that set up the MCP server.
 * Every link names a corpus page by its path under /docs, and the home takes
 * each link's title and note from that page's title and description, so a
 * renamed page shows its new title and a missing page drops out of the home
 * (resolveDocsHome) with a `docs_home_pages_missing` warning.
 *
 * dfo-docs lists every path here in `required-pages.yaml` (used_by "docs
 * home"), and its publish refuses a corpus that lacks one, as it does for the
 * paths in nav.ts. Add a path there before linking to it here.
 */

export type DocsHomeJob = {
    /** The job's name, after its number. */
    name: string;
    /** The heading under the name: what the reader gets done. */
    title: string;
    lede: string;
    paths: string[];
};

/** An entry for machines: the address a client calls, and either the corpus
 *  page that documents it (`path`) or the site URL that serves it (`href`). */
export type DocsHomeMachine = { title: string; address: string } & (
    { path: string } | { href: string; note: string }
);

export const DOCS_HOME_JOBS: DocsHomeJob[] = [
    {
        name: 'Retrieve and cite',
        title: 'Find a figure and say where it came from',
        lede: 'Search the data, download it with its sources, check it, and cite the version you used.',
        paths: [
            'use/find-a-figure',
            'data/where-the-numbers-come-from',
            'data/known-limitations',
            'data/cite',
        ],
    },
    {
        name: 'Explore and create',
        title: 'Ask questions and make charts',
        lede: 'Ask in plain language in Studio or in your own assistant, and share what you make.',
        paths: [
            'use/studio',
            'use/connect-an-assistant',
            'use/how-the-dfo-answers',
            'use/when-it-cannot-answer',
        ],
    },
    {
        name: 'Build and embed',
        title: 'Put DFO data in your page or code',
        lede: 'Embed live charts, call the API from the SDKs or over HTTP, or connect an agent.',
        paths: ['build/quickstart', 'build/embed', 'build/http-api', 'build/build-an-agent'],
    },
];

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
    { title: 'Skills', address: '/docs/skills/<skill>.zip', path: 'use/skills-in-your-agent' },
];

/** The pages the MCP panel links to for setup. */
export const DOCS_HOME_SETUP_PATHS = ['use/connect-an-assistant', 'build/build-an-agent'];

/** Every corpus page the home links to, by path under /docs. */
export const docsHomePaths = (): string[] => [
    ...new Set([
        ...DOCS_HOME_JOBS.flatMap((job) => job.paths),
        ...DOCS_HOME_MACHINES.flatMap((entry) => ('path' in entry ? [entry.path] : [])),
        ...DOCS_HOME_SETUP_PATHS,
    ]),
];

export type DocsHomeLink = { title: string; href: string; note: string };

export type DocsHome = {
    jobs: (Omit<DocsHomeJob, 'paths'> & { links: DocsHomeLink[] })[];
    machines: (DocsHomeLink & { address: string })[];
    setup: DocsHomeLink[];
    /** The home's paths the corpus holds no page for, in the home's order. */
    missing: string[];
};

/** The home's links in `corpus`, each titled and described by its page. A
 *  path the corpus lacks drops out and is listed in `missing`. */
/** What resolveDocsHome reads of a corpus (DocsCorpus has it): each page's
 *  title and description, by slugs. */
export type DocsHomeSource = {
    source: {
        getPage: (
            slugs: string[],
        ) => { data: { title: string; description?: string | undefined } } | undefined;
    };
};

export const resolveDocsHome = (corpus: DocsHomeSource): DocsHome => {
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

    const jobs = DOCS_HOME_JOBS.map(({ paths, ...job }) => ({ ...job, links: links(paths) }));
    const machines = DOCS_HOME_MACHINES.flatMap((entry) => {
        if (!('path' in entry)) {
            return [entry];
        }

        const found = link(entry.path);

        return found ? [{ ...found, title: entry.title, address: entry.address }] : [];
    });
    const setup = links(DOCS_HOME_SETUP_PATHS);

    return { jobs, machines, setup, missing: [...missing] };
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
