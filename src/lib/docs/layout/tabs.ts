import type * as PageTree from 'fumadocs-core/page-tree';

/**
 * The docs area tabs: the `tabs` list in the corpus's root `meta.json`
 * (dfo-docs docs/contracts/docs-corpus.md, "Tabs"). Each tab names folder or
 * page paths under /docs, and a page belongs to the tab whose entry is its
 * longest prefix on path-segment boundaries. The home page belongs to the
 * first tab, which links to it. The site keeps no folder names of its own:
 * the tab row, the sidebar each tab shows and the active tab all come from
 * this list.
 */

/** One area tab of the root `meta.json`; `source.ts` parses it. */
export type DocsTab = {
    title: string;
    /** A site icon name (`Icon`'s `name`); one the site lacks shows no icon. */
    icon?: string;
    /** Folder or page paths under /docs, without slashes at either end. */
    paths: string[];
};

/** One tab as the tab row draws it: where it links, and the entries the
 *  active tab is worked out from. */
export type DocsTabLink = { title: string; icon?: string; url: string; paths: string[] };

/** A page's path under /docs from its URL: `/docs/start/quickstart` is
 *  `start/quickstart`, `/docs` is `""`, and a URL outside /docs is null. */
export const docsPathOf = (url: string): string | null => {
    const pathname = url.split(/[?#]/, 1)[0]!.replace(/\/+$/, '');

    if (pathname === '/docs') {
        return '';
    }

    return pathname.startsWith('/docs/') ? pathname.slice('/docs/'.length) : null;
};

const within = (pagePath: string, entry: string): boolean =>
    pagePath === entry || pagePath.startsWith(`${entry}/`);

/** The index of the tab `pagePath` belongs to: for the home page the first
 *  tab, unless its `paths` is empty and so the tab is hidden; otherwise the
 *  tab whose entry is its longest prefix; -1 for a path no tab covers. */
export const tabIndexOf = (pagePath: string, tabs: readonly Pick<DocsTab, 'paths'>[]): number => {
    if (pagePath === '') {
        return tabs[0] && tabs[0].paths.length > 0 ? 0 : -1;
    }

    let best = -1;
    let length = -1;

    tabs.forEach((tab, index) => {
        for (const entry of tab.paths) {
            if (entry.length > length && within(pagePath, entry)) {
                best = index;
                length = entry.length;
            }
        }
    });

    return best;
};

// A folder's path under /docs: its corpus directory (`$id`) without the
// `(group)` segments, which add nothing to a page's URL.
const folderPathOf = (folder: PageTree.Folder): string | null =>
    folder.$id === undefined
        ? null
        : folder.$id
              .split('/')
              .filter((part) => !/^\(.*\)$/.test(part))
              .join('/');

type Owner = (pagePath: string) => number;

// The tab of the first page at or after the start of `nodes`, in reading
// order, with folder index pages first; undefined when there is none. A link
// outside /docs takes `inherited`, the tab of the folder it sits in.
const leadTab = (nodes: PageTree.Node[], owner: Owner, inherited: number): number | undefined => {
    for (const node of nodes) {
        if (node.type === 'page') {
            const pagePath = docsPathOf(node.url);

            return pagePath === null ? inherited : owner(pagePath);
        }

        if (node.type === 'folder') {
            const folderPath = folderPathOf(node);
            const folderTab = folderPath === null ? inherited : owner(folderPath);
            const indexPath = node.index ? docsPathOf(node.index.url) : null;
            const lead = node.index
                ? indexPath === null
                    ? folderTab
                    : owner(indexPath)
                : leadTab(node.children, owner, folderTab);

            if (lead !== undefined) {
                return lead;
            }
        }
    }

    return undefined;
};

// The nodes of `nodes` that belong to tab `tab`. `inherited` is the tab of the
// folder they sit in, which a link outside /docs takes. A folder of another
// tab gives up its own entry and keeps its children that belong here in its
// place, so `build/share` sits at the top of its tab when another tab owns
// the Build folder; its index page goes the same way when this tab
// owns it. A separator belongs to the tab of the first page after it.
const nodesOf = (
    nodes: PageTree.Node[],
    tab: number,
    owner: Owner,
    inherited: number,
): PageTree.Node[] => {
    const kept: PageTree.Node[] = [];

    nodes.forEach((node, position) => {
        if (node.type === 'separator') {
            if (leadTab(nodes.slice(position + 1), owner, inherited) === tab) {
                kept.push(node);
            }

            return;
        }

        if (node.type === 'page') {
            const pagePath = docsPathOf(node.url);

            if ((pagePath === null ? inherited : owner(pagePath)) === tab) {
                kept.push(node);
            }

            return;
        }

        const folderPath = folderPathOf(node);
        const folderTab = folderPath === null ? inherited : owner(folderPath);
        const children = nodesOf(node.children, tab, owner, folderTab);
        const indexPath = node.index ? docsPathOf(node.index.url) : null;
        const ownsIndex =
            node.index !== undefined && (indexPath === null ? folderTab : owner(indexPath)) === tab;

        if (folderTab !== tab) {
            if (node.index && ownsIndex) {
                kept.push(node.index);
            }

            kept.push(...children);
            return;
        }

        const index = ownsIndex ? node.index : undefined;

        if (index || children.some((child) => child.type !== 'separator')) {
            kept.push({ ...node, index, children });
        }
    });

    // A separator heads the nodes after it, so one with none before the next
    // separator, or at the end, goes.
    return kept.filter(
        (node, i) =>
            node.type !== 'separator' || (kept[i + 1] && kept[i + 1]!.type !== 'separator'),
    );
};

/** The docs home's URL, which the first tab links to. */
// The folder of a tab's first path holds the tab's landing and every page
// under it, so it stays open and cannot fold. The home, which belongs to the
// first tab, becomes that folder's link when the folder has no index page of
// its own: Get started opens on the docs home with its pages under it.
const withLandingFolder = (nodes: PageTree.Node[], tab: DocsTab): PageTree.Node[] => {
    const home = nodes.find((node) => node.type === 'page' && node.url === DOCS_HOME_URL);
    const landing = nodes.find(
        (node): node is PageTree.Folder =>
            node.type === 'folder' && folderPathOf(node) === tab.paths[0],
    );

    if (!landing) {
        return nodes;
    }

    const index = landing.index ?? (home?.type === 'page' ? home : undefined);
    const folder: PageTree.Folder = { ...landing, index, defaultOpen: true, collapsible: false };

    return nodes
        .filter((node) => !(node === home && index === home))
        .map((node) => (node === landing ? folder : node));
};

export const DOCS_HOME_URL = '/docs';

const firstUrl = (nodes: PageTree.Node[]): string | undefined => {
    for (const node of nodes) {
        if (node.type === 'page' && docsPathOf(node.url) !== null) {
            return node.url;
        }

        if (node.type === 'folder') {
            const url = node.index?.url ?? firstUrl(node.children);

            if (url) {
                return url;
            }
        }
    }

    return undefined;
};

/**
 * The page tree the docs layout shows, and the tab row above it. With tabs,
 * each tab that holds a page becomes a root folder of the tree, so the
 * sidebar shows the tree of the tab the current page belongs to; a tab with
 * no pages is left out of both, and so is a tab whose `paths` is empty. The
 * first tab holds the home and links to it; every other tab links to its
 * first page in reading order. With no tabs, the tree is the corpus's own
 * and the row is empty. `version` names the tree. Each docs page renders its
 * own shell, so a client navigation shows the tree of the corpus version that
 * served that page.
 */
export const tabbedTree = (
    tree: PageTree.Root,
    tabs: readonly DocsTab[] | undefined,
    version: string,
): { tree: PageTree.Root; tabs: DocsTabLink[] } => {
    const $id = `docs:${version}`;

    if (!tabs || tabs.length === 0) {
        return { tree: { ...tree, $id }, tabs: [] };
    }

    const owner: Owner = (pagePath) => tabIndexOf(pagePath, tabs);
    const roots: PageTree.Folder[] = [];
    const links: DocsTabLink[] = [];

    tabs.forEach((tab, index) => {
        const children = withLandingFolder(nodesOf(tree.children, index, owner, -1), tab);
        const url = index === 0 ? DOCS_HOME_URL : firstUrl(children);

        if (!url || tab.paths.length === 0) {
            return;
        }

        roots.push({
            type: 'folder',
            $id: `tab:${index}`,
            name: tab.title,
            root: true,
            children,
        });
        links.push({ title: tab.title, icon: tab.icon, url, paths: tab.paths });
    });

    return { tree: { $id, name: tree.name, children: roots }, tabs: links };
};

/** One group of a tab-index page's list: a heading, when the tab's tree
 *  names one, and its pages in reading order. */
export type TabListGroup = { name?: PageTree.Folder['name']; pages: PageTree.Item[] };

const holds = (nodes: PageTree.Node[], url: string): boolean =>
    nodes.some(
        (node) =>
            (node.type === 'page' && node.url === url) ||
            (node.type === 'folder' && (node.index?.url === url || holds(node.children, url))),
    );

/**
 * The list a tab-index page (`template: tab-index`) shows under its body:
 * the tree of the tab in `tree` (tabbedTree's) that holds `landingUrl`,
 * without the landing itself. A separator, or a folder at the top of the
 * tab, starts a group under its name; the landing's own folder starts none.
 * Pages in no named group form one group with no heading, first in the list.
 * A folder further down reads as one link: to its index page, or, when it
 * has none, under its own name and description to its first page.
 * Empty when no tab holds `landingUrl`.
 */
export const tabListOf = (tree: PageTree.Root, landingUrl: string): TabListGroup[] => {
    const tab = tree.children.find(
        (node): node is PageTree.Folder => node.type === 'folder' && holds([node], landingUrl),
    );
    const loose: TabListGroup = { pages: [] };
    const named: TabListGroup[] = [];
    let current: TabListGroup = loose;

    const start = (name: TabListGroup['name']) => {
        current = { name, pages: [] };
        named.push(current);
    };

    const add = (page: PageTree.Item) => {
        if (page.url !== landingUrl) {
            current.pages.push(page);
        }
    };

    const nested = (nodes: PageTree.Node[]) => {
        for (const node of nodes) {
            if (node.type === 'separator') {
                start(node.name);
            } else if (node.type === 'page') {
                add(node);
            } else if (node.index) {
                add(node.index);
            } else {
                const url = firstUrl(node.children);

                if (url) {
                    add({ type: 'page', name: node.name, description: node.description, url });
                }
            }
        }
    };

    const top = (nodes: PageTree.Node[]) => {
        for (const node of nodes) {
            if (node.type === 'separator') {
                start(node.name);
            } else if (node.type === 'page') {
                add(node);
            } else if (node.index?.url === landingUrl) {
                top(node.children);
            } else {
                start(node.name);

                if (node.index) {
                    add(node.index);
                }

                nested(node.children);
                current = loose;
            }
        }
    };

    top(tab?.children ?? []);

    return [loose, ...named].filter((group) => group.pages.length > 0);
};

const twinOf = (url: string): string => (docsPathOf(url) === null ? url : `${url}.md`);

/** A tab-index page's list (tabListOf) as Markdown for its twin: a `##`
 *  heading for each named group, then one `- [Title](twin): description`
 *  line per page, linking to the page's twin. */
export const tabListMarkdown = (groups: TabListGroup[]): string =>
    groups
        .map((group) =>
            [
                ...(group.name === undefined ? [] : [`## ${String(group.name)}`, '']),
                ...group.pages.map((page) => {
                    const line = `- [${String(page.name)}](${twinOf(page.url)})`;

                    return typeof page.description === 'string' && page.description
                        ? `${line}: ${page.description}`
                        : line;
                }),
            ].join('\n'),
        )
        .join('\n\n');
