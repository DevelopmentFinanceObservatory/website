import 'server-only';

import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { localMd } from '@fumadocs/local-md';
import type * as PageTree from 'fumadocs-core/page-tree';
import { loader } from 'fumadocs-core/source';
import { pageSchema } from 'fumadocs-core/source/schema';
import { z } from 'zod';

import { openDocsBucket } from './bucket.ts';
import { createDocsPointer, type DocsPointer } from './pointer.ts';
import { remarkAlerts, remarkCorpusLinks, remarkMermaid, remarkTabs } from './remark.ts';
import { rewriteTwinLinks } from './twin.ts';
import { writeVendoredCorpus } from './vendored.ts';

/**
 * The docs corpus: a directory in the layout of the docs corpus contract
 * (dfo-docs docs/contracts/docs-corpus.md), read by `@fumadocs/local-md`.
 * `DOCS_BUCKET` names a bucket, and the site serves the version its
 * `current.json` names, checked once a minute (pointer.ts). Without it,
 * `DOCS_CORPUS_DIR` names a directory, and without that the site serves the
 * vendored corpus under src/content/dfo-docs/, rewritten into the contract
 * layout in a temporary directory (see vendored.ts).
 *
 * Each corpus is one `staticSource()` under one `loader()`, built once and
 * held by reference, so a new version means a new corpus object. A dynamic
 * source re-reads the directory on every call and can serve half of it while
 * files change.
 */

const frontmatterSchema = pageSchema.extend({
    id: z.string(),
    kind: z.enum(['page', 'skill', 'external']).default('page'),
    external_url: z.url().optional(),
    source_repo: z.string().optional(),
    source_path: z.string().optional(),
    source_commit: z.string().optional(),
    last_modified: z.string().optional(),
});

export type DocsFrontmatter = z.infer<typeof frontmatterSchema>;

const corpusInfoSchema = z.object({
    contract_version: z.literal(1),
    version: z.string(),
    redirects: z.array(z.object({ from: z.string(), to: z.string() })),
});

const createLoader = async (dir: string) => {
    const docs = localMd({
        dir,
        // `.mdx` runs as code and meta.js / meta.ts are imported, so the corpus
        // reads only Markdown and meta.json.
        include: ['**/*.md', '**/meta.json'],
        frontmatterSchema,
        mdOptions: {
            remarkPlugins: [remarkAlerts, remarkTabs, remarkMermaid, [remarkCorpusLinks, { dir }]],
            remarkCodeTabOptions: false,
            remarkNpmOptions: false,
            rehypeCodeOptions: {
                // Fumadocs merges its default theme pair into a single `theme`,
                // so both are named.
                themes: { light: 'github-light', dark: 'github-dark' },
                // Inline colours, so highlighting shows without a stylesheet.
                defaultColor: 'light',
                // An unknown fence language would throw while compiling.
                fallbackLanguage: 'text',
                icon: false,
            },
        },
    });

    return loader({ source: await docs.staticSource(), baseUrl: '/docs' });
};

type DocsLoader = Awaited<ReturnType<typeof createLoader>>;

export type DocsSourcePage = NonNullable<ReturnType<DocsLoader['getPage']>>;

export type DocsCrumb = { title: string; href?: string };

export type DocsCorpus = {
    dir: string;
    version: string;
    source: DocsLoader;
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

/** Opens the corpus in `dir`: reads its `corpus.json`, then every page's front
 *  matter and every `meta.json`. Pages compile when first rendered. */
export const openDocsCorpus = async (dir: string): Promise<DocsCorpus> => {
    const info = corpusInfoSchema.parse(
        JSON.parse(readFileSync(path.join(dir, 'corpus.json'), 'utf8')),
    );
    const source = await createLoader(dir);
    const redirects = new Map(info.redirects.map(({ from, to }) => [from, to]));
    const tree = source.getPageTree();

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

const VENDORED = path.join(process.cwd(), 'src/content/dfo-docs');

const defaultDir = (): string => {
    const configured = process.env.DOCS_CORPUS_DIR;

    if (configured) {
        return configured;
    }

    const dir = mkdtempSync(path.join(tmpdir(), 'dfo-docs-vendored-'));

    process.once('exit', () => rmSync(dir, { recursive: true, force: true }));
    writeVendoredCorpus(VENDORED, dir);

    return dir;
};

type Served = { fixed?: Promise<DocsCorpus>; pointer?: DocsPointer };

// Next bundles the docs pages and the docs route handlers apart, each with
// its own copy of this module, so the served corpus lives on globalThis: one
// per process, one pointer check a minute, and every route on one version.
const SERVED = Symbol.for('dfo.docs.served');
const served = ((globalThis as { [SERVED]?: Served })[SERVED] ??= {});

/** The corpus the site serves. */
export const docsCorpus = (): Promise<DocsCorpus> => {
    const bucket = process.env.DOCS_BUCKET;

    if (bucket) {
        served.pointer ??= createDocsPointer({
            bucket: openDocsBucket(bucket),
            open: openDocsCorpus,
        });

        return served.pointer.current();
    }

    // A corpus that fails to open is tried again on the next call.
    served.fixed ??= openDocsCorpus(defaultDir()).catch((error: unknown) => {
        served.fixed = undefined;
        throw error;
    });

    return served.fixed;
};

/** The Markdown twin of a page: its title as a heading, then its body with
 *  relative links made absolute. */
export const docsTwin = (page: DocsSourcePage): string =>
    `# ${page.data.title}\n\n${rewriteTwinLinks(page.path, page.data.content).trimStart()}`;
