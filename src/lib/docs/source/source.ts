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
 * A directory in the layout of the docs repository's corpus contract
 * (docs/contracts/docs-corpus.md), read by `@fumadocs/local-md`. Each corpus is one
 * `staticSource()`, built once: a dynamic source re-reads the directory on every call and can serve
 * half of it while files change.
 */

const frontmatterPath = z.string().regex(/^[^/](?:.*[^/])?$/);
const homeLinks = z.array(frontmatterPath);
const homeText = z.string().trim().min(1);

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

// local-md leaves out a page whose front matter fails this schema, and the docs pointer then
// refuses the version.
const frontmatterSchema = pageSchema
    .extend({
        id: z.string(),
        kind: z.enum(['page', 'skill', 'external']).default('page'),
        external_url: z.url({ protocol: /^https?$/ }).optional(),
        source_repo: z.string().optional(),
        source_path: z.string().optional(),
        source_commit: z.string().optional(),
        last_modified: z.string().optional(),
        // Any string, since the contract lets the corpus add templates. A page with an unknown one
        // draws as a plain page.
        template: z.string().optional(),
        date: z.iso.date().optional(),
        author: z.string().trim().min(1).optional(),
        tags: z.array(z.string().trim().min(1)).optional(),
        keywords: z.array(z.string().trim().min(1)).optional(),
        status: z.literal('draft').optional(),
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

// Fumadocs' meta schema drops keys it does not name. `tabs` stays unparsed here, so a malformed row
// drops that row and leaves the corpus open.
const metaSchema = baseMetaSchema.extend({ tabs: z.unknown().optional() });

const docsTabSchema = z.object({
    title: z.string().min(1),
    icon: z.string().optional(),
    paths: z.array(z.string().regex(/^[^/](?:.*[^/])?$/)),
});

export const logWarning = (message: string, fields: Record<string, unknown>) => {
    console.warn(JSON.stringify({ severity: 'WARNING', message, ...fields }));
};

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

// The site prefixes a redirect target with /docs, and a path that cannot climb or name a host keeps
// every redirect inside the docs.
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
        // `.mdx` runs as code and meta.js / meta.ts are imported, so the corpus reads only Markdown
        // and meta.json.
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
                themes: { light: dfoCodeTheme },
                defaultColor: 'light',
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
    parsedPages: DocsParsedPage[];
    tabs: DocsTab[] | undefined;
    roadmap: RoadmapData | null;
    redirect: (pagePath: string) => string | undefined;
    redirectPaths: string[];
    titleOf: (page: DocsSourcePage) => string;
    trailOf: (page: DocsSourcePage) => DocsCrumb[];
};

export const navUrl = (page: DocsSourcePage): string =>
    (page.data.frontmatter.kind === 'external' && page.data.frontmatter.external_url) || page.url;

const nameOf = (node: PageTree.Node): string => (typeof node.name === 'string' ? node.name : '');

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

/** A folder links when it has an index page, which is where its walk stops. */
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

/** Pages compile when first rendered. A roadmap that breaks its schemas rejects, so the docs
 *  pointer refuses the version. */
export const openDocsCorpus = async (dir: string): Promise<DocsCorpus> => {
    const info = corpusInfoSchema.parse(
        JSON.parse(readFileSync(path.join(dir, 'corpus.json'), 'utf8')),
    );
    const roadmap = readCorpusRoadmap(dir);
    const { source, parsedPages, tabs } = await createLoader(dir);
    const redirects = new Map(info.redirects.map(({ from, to }) => [from, to]));
    const tree = source.getPageTree();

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

    // A page whose title another page shares names its folder, so each tool's "Changelog" can be
    // told apart.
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

// Next bundles the docs pages and route handlers apart, each with its copy of this module, so the
// served corpus lives on globalThis and every route is on one version.
const SERVED = Symbol.for('dfo.docs.served');
const served = ((globalThis as { [SERVED]?: Served })[SERVED] ??= {});

const indexCorpus = async (corpus: DocsCorpus): Promise<void> => {
    const [{ docsSearchIndex }, { searchedApiOperations }] = await Promise.all([
        import('@/lib/docs/search/search'),
        import('@/lib/docs/reference/served'),
    ]);

    await docsSearchIndex(corpus, searchedApiOperations());
};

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

// Imported when a version loads, so this module stays free of components and `node --test` can load
// it.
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

/** Every call within one request answers the same version. Rejects while no corpus is set. */
export const docsCorpus = cache((): Promise<DocsCorpus> => {
    const setting = docsCorpusSetting();

    if (!setting) {
        return Promise.reject(new Error(DOCS_UNCONFIGURED));
    }

    if ('bucket' in setting) {
        return servedBucket(setting.bucket).pointer.current();
    }

    // A corpus that fails to open is tried again on the next call. A search before its index is
    // built waits for it.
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

export const docsTwin = (page: DocsSourcePage, tree?: PageTree.Root): string => {
    const twin = `# ${page.data.title}\n\n${rewriteTwinLinks(page.path, blocksAsMarkdown(page.data.content)).trimStart()}`;
    const list =
        tree && page.data.frontmatter.template === 'tab-index'
            ? tabListMarkdown(tabListOf(tree, page.url))
            : '';

    return list ? `${twin.trimEnd()}\n\n${list}\n` : twin;
};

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
        return none;
    }
};
