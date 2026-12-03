import type * as PageTree from 'fumadocs-core/page-tree';

/**
 * The docs area tabs: the `tabs` list in the corpus's root `meta.json`
 * (dfo-docs docs/contracts/docs-corpus.md, "Tabs"). Each tab names folder or
 * page paths under /docs, and a page belongs to the tab whose entry is its
 * longest prefix on path-segment boundaries. The home page belongs to none.
 * The site keeps no folder names of its own: the tab row, the sidebar each tab
 * shows and the active tab all come from this list.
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

/** A page's path under /docs from its URL: `/docs/build/share` is
 *  `build/share`, `/docs` is `""`, and a URL outside /docs is null. */
export const docsPathOf = (url: string): string | null => {
    const pathname = url.split(/[?#]/, 1)[0]!.replace(/\/+$/, '');

    if (pathname === '/docs') {
        return '';
    }

    return pathname.startsWith('/docs/') ? pathname.slice('/docs/'.length) : null;
};

const within = (pagePath: string, entry: string): boolean =>
    pagePath === entry || pagePath.startsWith(`${entry}/`);

/** The index of the tab `pagePath` belongs to: the tab whose entry is its
 *  longest prefix, or -1 for the home page and a path no entry covers. */
export const tabIndexOf = (pagePath: string, tabs: readonly Pick<DocsTab, 'paths'>[]): number => {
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
// place, so `build/share` sits at the top of its tab instead of under a
// "Build with the DFO" folder; its index page goes the same way when this tab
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
 * no pages is left out of both. With no tabs, the tree is the corpus's own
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
        const children = nodesOf(tree.children, index, owner, -1);
        const url = firstUrl(children);

        if (!url) {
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
