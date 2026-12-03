import Link from 'next/link';
import type { ComponentProps, ReactElement, ReactNode } from 'react';
import ReactMarkdown, { type Components } from 'react-markdown';
import { common } from 'lowlight';
import rehypeHighlight from 'rehype-highlight';
import remarkGfm from 'remark-gfm';

import { csvLanguage } from './csvLanguage';
import styles from './Docs.module.scss';
import DocsMermaid from './DocsMermaid';
import DocsTabs from './DocsTabs';

import { isSourcePageHref } from '@/components/atoms/SourceLink/SourceLink';
import { isDocsHref } from '@/lib/docs/href';
import { remarkHeadingIds } from '@/lib/docs/search/headingIds';
import { remarkAlerts, remarkMermaid, remarkPageLinks, remarkTabs } from '@/lib/docs/source/remark';

/* eslint-disable @typescript-eslint/no-explicit-any -- mdast / hast nodes, walked shallowly */

const CALLOUT_TITLES: Record<string, string> = {
    note: 'Note',
    tip: 'Tip',
    important: 'Important',
    warning: 'Warning',
    caution: 'Caution',
};

const heading = (Tag: 'h2' | 'h3' | 'h4') => {
    // The id comes from remarkHeadingIds.
    const Heading = ({ id, children }: { id?: string; children?: ReactNode }) => (
        <Tag id={id} className={styles[Tag]}>
            {children}
        </Tag>
    );

    return Heading;
};

// What MkDocs gets from Pygments (QA-11). The corpus is python, bash, json,
// yaml, toml, r and html — all in highlight.js's common set — plus `csv`,
// which highlight.js has no grammar for, so we bring our own.
//
// `languages` REPLACES that common set rather than adding to it, so it is
// spread back in: passing `csv` alone leaves python and the rest with a
// grammar register that does not know them, and every sample goes plain.
//
// A fence with no language stays plain by design: `detect` is off rather
// than guessing at console output. Token colours are ours, in
// Docs.module.scss.
// Typed off the prop rather than off `unified`: that package reaches us
// through react-markdown, and a store with a strict node_modules layout
// (pnpm — the client's) will not resolve what we have not declared.
const rehypePlugins: ComponentProps<typeof ReactMarkdown>['rehypePlugins'] = [
    [rehypeHighlight, { detect: false, languages: { ...common, csv: csvLanguage } }],
];

/** One corpus page's markdown as a React tree, built on the server: GFM
 *  tables, GitHub alerts, tab sets, highlighted and titled code blocks,
 *  Mermaid diagrams, anchored headings and site-relative links. `file` is the
 *  page's path in the corpus, which its relative links resolve against.
 *  react-markdown's `Markdown` is a pure, synchronous function of its props,
 *  so it is called here and the tree it returns can be kept and rendered on
 *  later requests (see Docs.tsx). */
export const renderMarkdown = (file: string, source: string): ReactElement => {
    // The `docs-*` elements are our own (see lib/docs/source/remark); the
    // Components map only types the HTML ones, so the extras ride in on the
    // side.
    const components = {
        h2: heading('h2'),
        h3: heading('h3'),
        h4: heading('h4'),
        a: ({ href: to = '', children }) => {
            // A skill's zip: a file to save, so no client navigation and no prefetch.
            if (/^\/docs\/.*\.zip$/.test(to)) {
                return (
                    <a href={to} download>
                        {children}
                    </a>
                );
            }

            return /^https?:/.test(to) ? (
                <a href={to} target="_blank" rel="noreferrer">
                    {children}
                </a>
            ) : (
                // A source's page and a docs page have no prefetch; see
                // SourceLink and isDocsHref.
                <Link
                    href={to}
                    prefetch={isSourcePageHref(to) || isDocsHref(to) ? false : undefined}
                >
                    {children}
                </Link>
            );
        },
        'docs-tabs': ({ children }: { children?: ReactNode }) => <DocsTabs>{children}</DocsTabs>,
        // The panel keeps its label on the element: DocsTabs runs on the
        // client and receives these already rendered, so a prop would not
        // survive the crossing.
        'docs-tab': ({ children, ...props }: { children?: ReactNode }) => (
            <div data-label={(props as Record<string, string>)['data-label']}>{children}</div>
        ),
        'docs-callout': ({ children, ...props }: { children?: ReactNode }) => {
            const { 'data-kind': kind = '', 'data-title': title } = props as Record<
                string,
                string | undefined
            >;

            return (
                <aside className={styles.callout} data-kind={kind}>
                    <p className={styles.calloutTitle}>{title || CALLOUT_TITLES[kind]}</p>
                    {children}
                </aside>
            );
        },
        'docs-mermaid': (props: Record<string, string | undefined>) => (
            <DocsMermaid source={props['data-source'] ?? ''} />
        ),
        pre: ({ node, children }) => {
            const title = (node as any)?.children?.[0]?.data?.meta?.match(/title="([^"]+)"/)?.[1];

            return (
                <figure className={styles.code}>
                    {title && <figcaption className={styles.codeTitle}>{title}</figcaption>}
                    <pre>{children}</pre>
                </figure>
            );
        },
        table: ({ children }: { children?: ReactNode }) => (
            <div className={styles.tableScroll}>
                <table>{children}</table>
            </div>
        ),
    } as Components;

    return (
        <div className={styles.prose}>
            {ReactMarkdown({
                remarkPlugins: [
                    remarkGfm,
                    remarkHeadingIds,
                    remarkAlerts,
                    remarkTabs,
                    remarkMermaid,
                    [remarkPageLinks, { file }],
                ],
                rehypePlugins,
                components,
                children: source,
            })}
        </div>
    );
};
