import 'server-only';

import { setImmediate as yieldToEventLoop } from 'node:timers/promises';

import { Callout } from 'fumadocs-ui/components/callout';
import { Tab, Tabs, TabsList, TabsTrigger } from 'fumadocs-ui/components/tabs';
import defaultMdxComponents from 'fumadocs-ui/mdx';
import {
    Children,
    isValidElement,
    type ComponentProps,
    type ReactElement,
    type ReactNode,
} from 'react';

import DocsAddress from './DocsAddress';
import DocsMermaid from './DocsMermaid';

import { tabSetOf } from '@/lib/docs/source/blocks';
import type { DocsCorpus, DocsSourcePage } from '@/lib/docs/source/source';

/**
 * A corpus page's body as DocsShellPage draws it: the page's compiled
 * Markdown rendered with Fumadocs' components and the elements of the corpus
 * blocks. The docs pointer renders every page of a version this way before
 * the version goes live (renderCorpusPages), so a page that fails to render
 * refuses the version.
 */

type Props = Record<string, unknown> & { children?: ReactNode };

const CALLOUT_TYPES: Record<string, 'info' | 'idea' | 'warn' | 'error'> = {
    note: 'info',
    tip: 'idea',
    important: 'info',
    warning: 'warn',
    caution: 'error',
};

// The header a code block shows when its fence names no title: the fence's
// language, by name where the name differs from the fence's word. Shell
// commands name where they run.
const LANGUAGES: Record<string, string> = {
    sh: 'Terminal',
    bash: 'Terminal',
    shell: 'Terminal',
    shellscript: 'Terminal',
    json: 'JSON',
    jsonc: 'JSON',
    python: 'Python',
    py: 'Python',
    r: 'R',
    toml: 'TOML',
    yaml: 'YAML',
    html: 'HTML',
    ts: 'TypeScript',
    js: 'JavaScript',
    sql: 'SQL',
    text: 'Text',
    txt: 'Text',
    plaintext: 'Text',
    http: 'HTTP',
};

// The fence language, from the `language-*` class rehypeCodeOptions puts on
// the block's <code> (source.ts).
const languageOf = (children: ReactNode): string | undefined => {
    const code = Children.toArray(children).find((child) => isValidElement(child));
    const className = isValidElement<{ className?: string }>(code) ? code.props.className : '';

    return /language-([\w-]+)/.exec(className ?? '')?.[1];
};

const DefaultPre = defaultMdxComponents.pre;

// Fumadocs' Markdown components, whose links go through DocsLink (DocsShell),
// and the elements the corpus remark plugins name (src/lib/docs/source/remark.ts).
const components = {
    ...defaultMdxComponents,
    // Every block gets a header, so its copy button sits in the header and
    // never over the end of a long line.
    pre: (props: ComponentProps<'pre'>) => {
        const language = languageOf(props.children);
        const title = props.title ?? LANGUAGES[language ?? ''] ?? language ?? 'Code';

        return <DefaultPre {...props} title={title} />;
    },
    'docs-callout': ({ children, ...props }: Props) => (
        <Callout
            type={CALLOUT_TYPES[String(props['data-kind'])] ?? 'info'}
            title={props['data-title'] as string | undefined}
        >
            {children}
        </Callout>
    ),
    // A tab set whose labels share a group (blocks.ts) keeps the reader's
    // choice across pages and visits. Labels that cannot be values fall back
    // to index values, with no stored choice (tabSetOf).
    'docs-tabs': ({ children }: Props) => {
        const tabs = Children.toArray(children).filter((child): child is ReactElement<Props> =>
            isValidElement(child),
        );
        const labels = tabs.map((tab) => String(tab.props['data-label'] ?? ''));
        const { values, groupId } = tabSetOf(labels);

        return (
            <Tabs defaultValue={values[0]} groupId={groupId} persist={groupId !== undefined}>
                <TabsList>
                    {labels.map((label, index) => (
                        <TabsTrigger key={index} value={values[index]}>
                            {label}
                        </TabsTrigger>
                    ))}
                </TabsList>
                {tabs.map((tab, index) => (
                    <Tab key={index} value={values[index]}>
                        {tab.props.children}
                    </Tab>
                ))}
            </Tabs>
        );
    },
    // local-md gives images no dimensions, which next/image requires.
    // eslint-disable-next-line @next/next/no-img-element, jsx-a11y/alt-text -- alt comes from the Markdown spread
    img: (props: ComponentProps<'img'>) => <img {...props} />,
    'docs-tab': ({ children }: Props) => <div>{children}</div>,
    'docs-mermaid': (props: Props) => <DocsMermaid source={String(props['data-source'])} />,
    'docs-address': (props: Props) => (
        <DocsAddress address={String(props['data-address'])} label={String(props['data-label'])} />
    ),
};

/** The body and outline of `page`, rendered with the docs components.
 *  `@fumadocs/local-md` compiles a page once per corpus and keeps it. */
export const renderPageBody = async (page: DocsSourcePage) =>
    (await page.data.load()).render(components);

/** Renders the body of every page of `corpus` that has one (an external
 *  package's page has none), and rejects when one fails. The check runs on
 *  the request thread, so it yields to the event loop after each page. */
export const renderCorpusPages = async (corpus: DocsCorpus): Promise<void> => {
    for (const page of corpus.source.getPages()) {
        if (page.data.frontmatter.kind !== 'external') {
            await renderPageBody(page);
            await yieldToEventLoop();
        }
    }
};
