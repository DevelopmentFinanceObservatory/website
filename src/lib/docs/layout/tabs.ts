import type * as PageTree from 'fumadocs-core/page-tree';

/**
 * A page belongs to the tab whose entry is its longest prefix on path-segment boundaries. The home
 * page belongs to the first tab, which links to it.
 */

export type DocsTab = {
    title: string;
    icon?: string;
    paths: string[];
};

export type DocsTabLink = { title: string; icon?: string; url: string; paths: string[] };

export const docsPathOf = (url: string): string | null => {
    const pathname = url.split(/[?#]/, 1)[0]!.replace(/\/+$/, '');

    if (pathname === '/docs') {
        return '';
    }

    return pathname.startsWith('/docs/') ? pathname.slice('/docs/'.length) : null;
};

const within = (pagePath: string, entry: string): boolean =>
    pagePath === entry || pagePath.startsWith(`${entry}/`);

/** The home page is in the first tab, unless its `paths` is empty and so the tab is hidden. -1
 *  for a path no tab covers. */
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

const folderPathOf = (folder: PageTree.Folder): string | null =>
    folder.$id === undefined
        ? null
        : folder.$id
              .split('/')
              .filter((part) => !/^\(.*\)$/.test(part))
              .join('/');

type Owner = (pagePath: string) => number;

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

// A link outside /docs takes `inherited`, the tab of the folder it sits in. A separator belongs to
// the tab of the first page after it.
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

    return kept.filter(
        (node, i) =>
            node.type !== 'separator' || (kept[i + 1] && kept[i + 1]!.type !== 'separator'),
    );
};

// The folder of a tab's first path stays open and cannot fold. The home becomes that folder's link
// when the folder has no index page.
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
 * `version` names the tree: each docs page renders its own shell, so a client navigation shows the
 * tree of the corpus version that served that page.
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

export type TabListGroup = { name?: PageTree.Folder['name']; pages: PageTree.Item[] };

const holds = (nodes: PageTree.Node[], url: string): boolean =>
    nodes.some(
        (node) =>
            (node.type === 'page' && node.url === url) ||
            (node.type === 'folder' && (node.index?.url === url || holds(node.children, url))),
    );

/**
 * Pages in no named group come first, with no heading. A folder below the top of the tab reads as
 * one link.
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
