import 'server-only';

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
import { renderToReadableStream } from 'react-server-dom-webpack/server';

import DocsAddress from './DocsAddress';
import DocsFigure from './DocsFigure';
import DocsNote from './DocsNote';
import DocsMermaid from './DocsMermaid';

import { tabSetOf } from '@/lib/docs/source/blocks';
import type { DocsSourcePage } from '@/lib/docs/source/source';

/**
 * A corpus page's body as DocsShellPage draws it: the page's compiled
 * Markdown rendered with Fumadocs' components and the elements of the corpus
 * blocks. Before a version goes live, the docs pointer renders every page
 * body through React's server component renderer (prerenderPageBody), so a
 * page whose server components throw refuses the version.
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
    // A phrase with a note (remarkNotes): two spans, the phrase and the note.
    'docs-note': ({ children }: Props) => {
        const parts = Children.toArray(children).filter((child): child is ReactElement<Props> =>
            isValidElement(child),
        );
        const part = (name: string) =>
            parts.find((child) => child.props[name] !== undefined)?.props.children;

        return <DocsNote phrase={part('data-note-phrase')} note={part('data-note-text')} />;
    },
    // local-md gives images no dimensions, which next/image requires.
    // eslint-disable-next-line @next/next/no-img-element, jsx-a11y/alt-text -- alt comes from the Markdown spread
    img: (props: ComponentProps<'img'>) => <img {...props} />,
    'docs-tab': ({ children }: Props) => <div>{children}</div>,
    'docs-mermaid': (props: Props) => <DocsMermaid source={String(props['data-source'])} />,
    'docs-figure': ({ children, ...props }: Props) => (
        <DocsFigure
            wide={String(props['data-wide'])}
            narrow={String(props['data-narrow'])}
            alt={String(props['data-alt'])}
            stepped={props['data-stepped'] === 'true'}
        >
            {children}
        </DocsFigure>
    ),
    'docs-address': (props: Props) => (
        <DocsAddress address={String(props['data-address'])} label={String(props['data-label'])} />
    ),
};

/** The body and outline of `page`, rendered with the docs components.
 *  `@fumadocs/local-md` compiles a page once per corpus and keeps it. */
export const renderPageBody = async (page: DocsSourcePage) =>
    (await page.data.load()).render(components);

// Every client component the body uses resolves to a placeholder entry, so
// the server renderer writes it as a reference, as it does for a request,
// where the browser bundle supplies the module. The renderer looks the
// reference up by its module id, or by the id without its `#export` suffix.
const CLIENT_MODULES: Record<string, { id: string; chunks: string[]; name: string }> = new Proxy(
    {},
    {
        get: (_target, key) =>
            typeof key === 'string'
                ? { id: key, chunks: [], name: key.split('#')[1] ?? '*' }
                : undefined,
    },
);

/**
 * Renders `page`'s body with React's server component renderer, the one Next
 * runs for the docs pages, and rejects with the first error a component
 * throws. Every server component in the body runs, the docs components above
 * and Fumadocs' server components included. A client component (a `'use
 * client'` module, such as Fumadocs' Tabs, Heading and CodeBlock, DocsMermaid,
 * DocsAddress, DocsFigureSteps and DocsNote) is written as a reference with
 * its props: React DOM runs its code only when a request renders the page to
 * HTML, so a client component that throws is outside this check. React DOM's
 * server renderer cannot run here: under the `react-server` condition this
 * module is bundled with, `react-dom/server` throws on import.
 */
export const prerenderPageBody = async (page: DocsSourcePage): Promise<void> => {
    const { body } = await renderPageBody(page);
    const errors: unknown[] = [];
    const stream: ReadableStream<Uint8Array> = renderToReadableStream(<>{body}</>, CLIENT_MODULES, {
        onError: (error: unknown) => {
            errors.push(error);
        },
    });

    // The renderer reports a component's error to onError and writes it
    // into the stream, so the stream is read to its end and the error
    // raised here.
    const reader = stream.getReader();

    while (!(await reader.read()).done) {
        // Read on to the end of the stream.
    }

    if (errors.length > 0) {
        throw errors[0];
    }
};
