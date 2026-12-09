import 'server-only';

import { readFileSync } from 'node:fs';
import path from 'node:path';

import { localMd } from '@fumadocs/local-md';
import type * as PageTree from 'fumadocs-core/page-tree';
import { loader } from 'fumadocs-core/source';
import { metaSchema as baseMetaSchema, pageSchema } from 'fumadocs-core/source/schema';
import { cache } from 'react';
import { z } from 'zod';

import { readCorpusRoadmap, type RoadmapData } from '../../roadmap/corpusRoadmap.ts';
import { dfoCodeTheme } from '../design/codeTheme.ts';
import {
    docsPathOf,
    tabIndexOf,
    tabListMarkdown,
    tabListOf,
    type DocsTab,
} from '../layout/tabs.ts';

import { openDocsBucket, type DocsBucket } from './bucket.ts';
import { ESSAYS_PATH, essaysPublished } from './essays.ts';
import { pointerStatus } from './corpusStatus.ts';
import { createDocsPointer, type DocsCorpusStatus, type DocsPointer } from './pointer.ts';
import { renderCorpusPages, type PageRenderer } from './prerender.ts';
import {
    remarkAddress,
    remarkAlerts,
    remarkCorpusLinks,
    remarkFigure,
    remarkMermaid,
    remarkNotes,
    remarkTabs,
} from './remark.ts';
import { DOCS_UNCONFIGURED, docsCorpusSetting } from './setting.ts';
import { blocksAsMarkdown, rewriteTwinLinks } from './twin.ts';

/**
 * The docs corpus: a directory in the layout of the docs corpus contract
 * (dfo-docs docs/contracts/docs-corpus.md), read by `@fumadocs/local-md`.
 * `DOCS_BUCKET` names a bucket, and the site serves the version its
 * `current.json` names, checked once a minute (pointer.ts). Without it,
 * `DOCS_CORPUS_DIR` names a directory, and without that there is no corpus
 * and the docs routes answer 503 (setting.ts).
 *
 * Each corpus is one `staticSource()` under one `loader()`, built once and
 * held by reference, so a new version means a new corpus object. A dynamic
 * source re-reads the directory on every call and can serve half of it while
 * files change.
 */

// A page path in front matter: no slash at either end.
const frontmatterPath = z.string().regex(/^[^/](?:.*[^/])?$/);
const homeLinks = z.array(frontmatterPath);
const homeText = z.string().trim().min(1);

// The docs home's text and page lists, on the corpus home (contract "Pages",
// `template: home`).
const docsHomeSchema = z.object({
    heading: homeText,
    jobs: z
        .array(
            z.object({
                name: homeText,
                title: homeText,
                lede: homeText,
                pages: homeLinks.min(1),
            }),
        )
        .min(1),
    connect: z.object({ title: homeText, text: homeText, pages: homeLinks }),
});

export type DocsHomeBlock = z.infer<typeof docsHomeSchema>;

// An essay without a calendar `date` (contract "Essays") fails the schema, as
// do malformed `blocks` or `home`. local-md then
// leaves the page out, and the docs pointer refuses a version
// with fewer pages than .md files (pointer.ts), so the site keeps serving the
// version before it.
const frontmatterSchema = pageSchema
    .extend({
        id: z.string(),
        kind: z.enum(['page', 'skill', 'external']).default('page'),
        external_url: z.url({ protocol: /^https?$/ }).optional(),
        source_repo: z.string().optional(),
        source_path: z.string().optional(),
        source_commit: z.string().optional(),
        last_modified: z.string().optional(),
        // Any string: the template rules key on the names they know, so a
        // page whose template the site does not know draws as a plain page
        // (contract "Pages": template keys are optional and additive).
        template: z.string().optional(),
        date: z.iso.date().optional(),
        author: z.string().trim().min(1).optional(),
        tags: z.array(z.string().trim().min(1)).optional(),
        // Words docs search matches as it matches the title; no page shows them.
        keywords: z.array(z.string().trim().min(1)).optional(),
        status: z.literal('draft').optional(),
        // A pattern's building blocks, as page paths (contract "Patterns").
        blocks: z.array(frontmatterPath).optional(),
        home: docsHomeSchema.optional(),
    })
    .superRefine((frontmatter, context) => {
        if (frontmatter.template === 'essay' && frontmatter.date === undefined) {
            context.addIssue({
                code: 'custom',
                path: ['date'],
                message: 'an essay needs a date (YYYY-MM-DD)',
            });
        }
    });

export type DocsFrontmatter = z.infer<typeof frontmatterSchema>;

// Fumadocs' meta schema drops keys it does not name, so the root meta.json's
// `tabs` list (the docs area tabs) is named here. It stays unparsed so a
// malformed row drops that row (`parseTabs`) and leaves the corpus open.
const metaSchema = baseMetaSchema.extend({ tabs: z.unknown().optional() });

const docsTabSchema = z.object({
    title: z.string().min(1),
    icon: z.string().optional(),
    paths: z.array(z.string().regex(/^[^/](?:.*[^/])?$/)),
});

export const logWarning = (message: string, fields: Record<string, unknown>) => {
    console.warn(JSON.stringify({ severity: 'WARNING', message, ...fields }));
};

// The valid rows of the `tabs` value. A row that fails its schema, or a value
// that is no list, is dropped with one `docs_tabs_rows_dropped` line.
const parseTabs = (raw: unknown): DocsTab[] | undefined => {
    if (raw === undefined) {
        return undefined;
    }

    if (!Array.isArray(raw)) {
        logWarning('docs_tabs_rows_dropped', { rows: null });

        return undefined;
    }

    const tabs: DocsTab[] = [];
    const dropped: number[] = [];

    raw.forEach((row: unknown, index) => {
        const parsed = docsTabSchema.safeParse(row);

        if (parsed.success) {
            tabs.push(parsed.data);
        } else {
            dropped.push(index);
        }
    });

    if (dropped.length > 0) {
        logWarning('docs_tabs_rows_dropped', { rows: dropped });
    }

    return tabs;
};

// A redirect target is a page path: the site prefixes it with /docs, and a
// path that cannot climb or name a host keeps every redirect inside the docs.
const pagePath = z
    .string()
    .refine(
        (value) =>
            value === '' || value.split('/').every((part) => /^(?!\.\.?$)[\w.-]+$/.test(part)),
        {
            error: 'a redirect target must be a page path',
        },
    );

const corpusInfoSchema = z.object({
    contract_version: z.literal(1),
    version: z.string(),
    redirects: z.array(z.object({ from: z.string(), to: pagePath })),
});

const createLoader = async (dir: string) => {
    const docs = localMd({
        dir,
        // `.mdx` runs as code and meta.js / meta.ts are imported, so the corpus
        // reads only Markdown and meta.json.
        include: ['**/*.md', '**/meta.json'],
        frontmatterSchema,
        metaSchema,
        mdOptions: {
            remarkPlugins: [
                remarkAlerts,
                remarkTabs,
                remarkMermaid,
                [remarkFigure, { dir }],
                remarkAddress,
                [remarkNotes, { dir }],
                [remarkCorpusLinks, { dir }],
            ],
            remarkCodeTabOptions: false,
            remarkNpmOptions: false,
            rehypeCodeOptions: {
                // One light theme whose colours are the site's tokens
                // (codeTheme.ts), inlined so highlighting shows without a
                // stylesheet.
                themes: { light: dfoCodeTheme },
                defaultColor: 'light',
                // `language-*` on each <code>, which names the block's header
                // (`components.pre` in DocsShell/pageBody.tsx) when the fence
                // has no title.
                addLanguageClass: true,
                // An unknown fence language would throw while compiling.
                fallbackLanguage: 'text',
                icon: false,
            },
        },
    });

    const files = await docs.staticSource();
    const pages = files.files.filter((file) => file.type === 'page');
    const root = files.files.find((file) => file.type === 'meta' && file.path === 'meta.json');
    const published = essaysPublished(pages.map((file) => file.data.frontmatter));
    const served = published
        ? files
        : {
              ...files,
              files: files.files.filter((file) => !file.path.startsWith(`${ESSAYS_PATH}/`)),
          };

    return {
        source: loader({ source: served, baseUrl: '/docs' }),
        parsedPages: pages.map((file) => ({ path: file.path, load: () => file.data.load() })),
        tabs: root?.type === 'meta' ? parseTabs(root.data.tabs) : undefined,
    };
};

type DocsLoader = Awaited<ReturnType<typeof createLoader>>['source'];

export type DocsSourcePage = NonNullable<ReturnType<DocsLoader['getPage']>>;

export type DocsCrumb = { title: string; href?: string };

export type DocsParsedPage = { path: string; load: () => Promise<unknown> };

export type DocsCorpus = {
    dir: string;
    version: string;
    source: DocsLoader;
    /** Every page local-md parsed from the directory, taken before the blog
     *  hold (essaysPublished) leaves the tech-blog folder out of `source`:
     *  its path in the corpus and the compile `source` pages share. */
    parsedPages: DocsParsedPage[];
    /** The area tabs of the root meta.json, or undefined when it has none. */
    tabs: DocsTab[] | undefined;
    /** The roadmap the Roadmap page draws, or null when the version has none
     *  (contract "Roadmap"). */
    roadmap: RoadmapData | null;
    /** The target of the redirect from a page path (`""` is the home page). */
    redirect: (pagePath: string) => string | undefined;
    redirectPaths: string[];
    /** The `<title>` of a page. */
    titleOf: (page: DocsSourcePage) => string;
    /** The breadcrumb above a page. */
    trailOf: (page: DocsSourcePage) => DocsCrumb[];
};

/** Where the nav shows a page: an external package's page is the nav's link
 *  to that package's own docs. */
export const navUrl = (page: DocsSourcePage): string =>
    (page.data.frontmatter.kind === 'external' && page.data.frontmatter.external_url) || page.url;

const nameOf = (node: PageTree.Node): string => (typeof node.name === 'string' ? node.name : '');

/** The folder that lists the page at `url` as one of its entries. A folder's
 *  own index page is the folder itself, so it has none. */
const parentFolder = (nodes: PageTree.Node[], url: string): PageTree.Folder | undefined => {
    for (const node of nodes) {
        if (node.type !== 'folder') {
            continue;
        }

        if (node.children.some((child) => child.type === 'page' && child.url === url)) {
            return node;
        }

        const hit = parentFolder(node.children, url);

        if (hit) {
            return hit;
        }
    }

    return undefined;
};

/** The folders above the page at `url`, outermost first, as crumbs. A folder
 *  links when it has an index page, which is where its walk stops. */
const folderTrail = (
    nodes: PageTree.Node[],
    url: string,
    trail: DocsCrumb[],
): DocsCrumb[] | undefined => {
    for (const node of nodes) {
        if (node.type === 'page' && node.url === url) {
            return trail;
        }

        if (node.type !== 'folder') {
            continue;
        }

        if (node.index?.url === url) {
            return trail;
        }

        const crumb = node.index
            ? { title: nameOf(node), href: node.index.url }
            : { title: nameOf(node) };
        const hit = folderTrail(node.children, url, [...trail, crumb]);

        if (hit) {
            return hit;
        }
    }

    return undefined;
};

/** Opens the corpus in `dir`: reads its `corpus.json` and its roadmap, then
 *  every page's front matter and every `meta.json`. Pages compile when first
 *  rendered. A roadmap that breaks its schemas rejects, so the docs pointer
 *  refuses the version. */
export const openDocsCorpus = async (dir: string): Promise<DocsCorpus> => {
    const info = corpusInfoSchema.parse(
        JSON.parse(readFileSync(path.join(dir, 'corpus.json'), 'utf8')),
    );
    const roadmap = readCorpusRoadmap(dir);
    const { source, parsedPages, tabs } = await createLoader(dir);
    const redirects = new Map(info.redirects.map(({ from, to }) => [from, to]));
    const tree = source.getPageTree();

    // A page no tab covers drops out of the tabbed navigation; the docs
    // publish check refuses such a corpus, so this is a backstop.
    if (tabs && tabs.length > 0) {
        const untabbed = source
            .getPages()
            .map((page) => docsPathOf(page.url))
            .filter((pagePath): pagePath is string => pagePath !== null && pagePath !== '')
            .filter((pagePath) => tabIndexOf(pagePath, tabs) === -1);

        if (untabbed.length > 0) {
            logWarning('docs_page_without_tab', { pages: untabbed });
        }
    }

    // A page whose title another page shares, in any case, names its folder,
    // so the "Changelog" of each tool reads "Changelog — IMF reader — DFO Docs".
    const seen = new Set<string>();
    const repeated = new Set<string>();

    for (const page of source.getPages()) {
        const key = page.data.title.toLowerCase();

        (seen.has(key) ? repeated : seen).add(key);
    }

    return {
        dir,
        version: info.version,
        source,
        parsedPages,
        tabs,
        roadmap,
        redirect: (pagePath) => redirects.get(pagePath),
        redirectPaths: [...redirects.keys()],
        titleOf: (page) => {
            const folder = repeated.has(page.data.title.toLowerCase())
                ? parentFolder(tree.children, navUrl(page))
                : undefined;

            return [page.data.title, folder && nameOf(folder), 'DFO Docs']
                .filter(Boolean)
                .join(' — ');
        },
        trailOf: (page) =>
            page.url === '/docs'
                ? []
                : [
                      { title: 'Docs', href: '/docs' },
                      ...(folderTrail(tree.children, navUrl(page), []) ?? []),
                  ],
    };
};

type Served = {
    fixed?: Promise<DocsCorpus>;
    bucket?: { bucket: DocsBucket; pointer: DocsPointer };
};

// Next bundles the docs pages and the docs route handlers apart, each with
// its own copy of this module, so the served corpus lives on globalThis: one
// per process, one pointer check a minute, and every route on one version.
const SERVED = Symbol.for('dfo.docs.served');
const served = ((globalThis as { [SERVED]?: Served })[SERVED] ??= {});

// Builds a version's docs search index, so its first search answers as fast
// as the rest.
const indexCorpus = async (corpus: DocsCorpus): Promise<void> => {
    const [{ docsSearchIndex }, { searchedApiOperations }] = await Promise.all([
        import('@/lib/docs/search/search'),
        import('@/lib/docs/reference/served'),
    ]);

    await docsSearchIndex(corpus, searchedApiOperations());
};

/** The pointer's `prepare`: renders every page body with `renderPage`
 *  (renderCorpusPages), then builds the search index with `index`. A page
 *  that fails to render rejects it, and the pointer refuses the version. */
export const prepareCorpusWith =
    ({
        renderPage,
        index,
    }: {
        renderPage: PageRenderer;
        index: (corpus: DocsCorpus) => Promise<void>;
    }) =>
    async (corpus: DocsCorpus): Promise<void> => {
        await renderCorpusPages(corpus, renderPage);
        await index(corpus);
    };

// The renderer is imported when a version loads, so this module stays free of
// components and `node --test` can load it.
const prepareCorpus = prepareCorpusWith({
    renderPage: async (page) => {
        const { prerenderPageBody } = await import('@/components/organisms/DocsShell/pageBody');

        await prerenderPageBody(page);
    },
    index: indexCorpus,
});

const servedBucket = (location: string) => {
    if (!served.bucket) {
        const bucket = openDocsBucket(location);

        served.bucket = {
            bucket,
            pointer: createDocsPointer({
                bucket,
                open: openDocsCorpus,
                prepare: prepareCorpus,
            }),
        };
    }

    return served.bucket;
};

/** The corpus the site serves. Within one request (a page and its
 *  generateMetadata) every call answers the same version. Rejects while no
 *  corpus is set; the docs routes answer 503 before they ask. */
export const docsCorpus = cache((): Promise<DocsCorpus> => {
    const setting = docsCorpusSetting();

    if (!setting) {
        return Promise.reject(new Error(DOCS_UNCONFIGURED));
    }

    if ('bucket' in setting) {
        return servedBucket(setting.bucket).pointer.current();
    }

    // A corpus that fails to open is tried again on the next call. Its search
    // index builds in the background; a search before it finishes waits for it.
    served.fixed ??= openDocsCorpus(setting.dir).then(
        (corpus) => {
            void indexCorpus(corpus).catch(() => undefined);

            return corpus;
        },
        (error: unknown) => {
            served.fixed = undefined;
            throw error;
        },
    );

    return served.fixed;
});

/** Where the files of the served version (its skill zips) are read from:
 *  the live version's `files/` in the docs bucket, or the corpus directory,
 *  where they sit at their paths under /docs. Rejects while no corpus is set. */
export const docsFiles = async (): Promise<
    { bucket: DocsBucket; prefix: string } | { dir: string }
> => {
    const setting = docsCorpusSetting();

    if (!setting) {
        throw new Error(DOCS_UNCONFIGURED);
    }

    if ('dir' in setting) {
        return { dir: setting.dir };
    }

    const current = servedBucket(setting.bucket);
    return { bucket: current.bucket, prefix: await current.pointer.files() };
};

/** The Markdown twin of a page: its title as a heading, then its body with
 *  each block the page draws in its plain Markdown form (blocksAsMarkdown)
 *  and relative links made absolute. A tab-index page then lists its tab's
 *  pages from `tree` (docsNavTree's), as the page does (tabListOf). */
export const docsTwin = (page: DocsSourcePage, tree?: PageTree.Root): string => {
    const twin = `# ${page.data.title}\n\n${rewriteTwinLinks(page.path, blocksAsMarkdown(page.data.content)).trimStart()}`;
    const list =
        tree && page.data.frontmatter.template === 'tab-index'
            ? tabListMarkdown(tabListOf(tree, page.url))
            : '';

    return list ? `${twin.trimEnd()}\n\n${list}\n` : twin;
};

/** The corpus the site serves against the one current.json names
 *  (DocsCorpusStatus), after the pointer's check when one is due or running
 *  (refresh). In DOCS_CORPUS_DIR mode the directory's version, with no
 *  pointer; with no corpus set, or one that fails to open, no live version. */
export const docsCorpusStatus = async (): Promise<DocsCorpusStatus> => {
    const setting = docsCorpusSetting();
    const none = { live_version: null, pointer_version: null, fallback: false };

    if (!setting) {
        return none;
    }

    if ('bucket' in setting) {
        return pointerStatus(servedBucket(setting.bucket).pointer);
    }

    try {
        return { ...none, live_version: (await docsCorpus()).version };
    } catch {
        // The 503 reports it; the docs pages surface the error itself.
        return none;
    }
};
