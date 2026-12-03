import classNames from 'classnames';
import type * as PageTree from 'fumadocs-core/page-tree';
import Link from 'next/link';

import styles from './Docs.module.scss';
import { DocsDisclosure } from './DocsDisclosure';

/** Whether `node` or anything under it is the current page. */
const holds = (node: PageTree.Node, current: string): boolean =>
    node.type === 'page'
        ? node.url === current
        : node.type === 'folder'
          ? node.index?.url === current || node.children.some((child) => holds(child, current))
          : false;

// A nav leaf or a folder's own index page, as a link; external pages open
// their own site.
const NodeLink = ({ item, current }: { item: PageTree.Item; current: string }) =>
    item.external ? (
        <a href={item.url} className={styles.itemLink} target="_blank" rel="noreferrer">
            {item.name} ↗
        </a>
    ) : (
        // No jump to the top of the document: that lands above the banner,
        // far from the text. DocsScroll puts the reader at the start of the
        // page they picked instead.
        <Link
            href={item.url}
            className={styles.itemLink}
            scroll={false}
            // Docs pages render per request (isDocsHref).
            prefetch={false}
            aria-current={item.url === current ? 'page' : undefined}
        >
            {item.name}
        </Link>
    );

const Nodes = ({ nodes, current }: { nodes: PageTree.Node[]; current: string }) => (
    <ul className={styles.items}>
        {nodes.map((node, index) => (
            <li
                key={node.$id ?? index}
                className={classNames(
                    styles.item,
                    (node.type === 'page'
                        ? node.url
                        : node.type === 'folder' && node.index?.url) === current &&
                        styles.itemActive,
                )}
            >
                {node.type === 'folder' ? (
                    // A folder unfolds only along the current page's branch.
                    <details className={styles.group} open={holds(node, current)}>
                        <summary className={styles.groupSummary}>
                            {node.index ? (
                                <NodeLink
                                    item={{ ...node.index, name: node.name }}
                                    current={current}
                                />
                            ) : (
                                <span className={styles.itemLink}>{node.name}</span>
                            )}
                        </summary>
                        <Nodes nodes={node.children} current={current} />
                    </details>
                ) : node.type === 'page' ? (
                    <NodeLink item={node} current={current} />
                ) : (
                    <span className={styles.itemLink}>{node.name}</span>
                )}
            </li>
        ))}
    </ul>
);

/**
 * The docs navigation, walked straight from the corpus's page tree and
 * rendered once as a "Contents" disclosure. The wrapper holds it open as the
 * sticky column on desktop and tablet, and leaves it folded above the page on
 * a phone. `current` is the URL the nav shows for the current page.
 */
const DocsTree = ({ nodes, current }: { nodes: PageTree.Node[]; current: string }) => (
    <nav className={styles.nav} aria-label="Documentation">
        <DocsDisclosure>
            <Nodes nodes={nodes} current={current} />
        </DocsDisclosure>
    </nav>
);

export default DocsTree;
