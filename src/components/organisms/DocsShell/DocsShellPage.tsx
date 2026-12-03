import { Callout } from 'fumadocs-ui/components/callout';
import { Tab, Tabs, TabsList, TabsTrigger } from 'fumadocs-ui/components/tabs';
import { DocsBody, DocsDescription, DocsPage, DocsTitle } from 'fumadocs-ui/layouts/docs/page';
import defaultMdxComponents from 'fumadocs-ui/mdx';
import {
    Children,
    isValidElement,
    type ComponentProps,
    type ReactElement,
    type ReactNode,
} from 'react';

import DocsMermaid from '@/components/organisms/Docs/DocsMermaid';
import type { DocsSourcePage } from '@/lib/docs/source/source';

/**
 * One corpus page in the Fumadocs page frame: title, description, the
 * compiled body and its outline. This is the plain form of the page; the
 * page template (page actions, breadcrumb, prev and next, last updated)
 * replaces this component and keeps its props.
 */

type Props = Record<string, unknown> & { children?: ReactNode };

const CALLOUT_TYPES: Record<string, 'info' | 'idea' | 'warn' | 'error'> = {
    note: 'info',
    tip: 'idea',
    important: 'info',
    warning: 'warn',
    caution: 'error',
};

// Fumadocs' Markdown components, whose links go through DocsLink (DocsShell),
// and the elements the corpus remark plugins name (src/lib/docs/source/remark.ts).
const components = {
    ...defaultMdxComponents,
    'docs-callout': ({ children, ...props }: Props) => (
        <Callout
            type={CALLOUT_TYPES[String(props['data-kind'])] ?? 'info'}
            title={props['data-title'] as string | undefined}
        >
            {children}
        </Callout>
    ),
    'docs-tabs': ({ children }: Props) => {
        const tabs = Children.toArray(children).filter((child): child is ReactElement<Props> =>
            isValidElement(child),
        );
        const labels = tabs.map((tab) => String(tab.props['data-label'] ?? ''));

        return (
            <Tabs defaultValue="0">
                <TabsList>
                    {labels.map((label, index) => (
                        <TabsTrigger key={index} value={String(index)}>
                            {label}
                        </TabsTrigger>
                    ))}
                </TabsList>
                {tabs.map((tab, index) => (
                    <Tab key={index} value={String(index)}>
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
};

const DocsShellPage = async ({ page }: { page: DocsSourcePage }) => {
    const { title, description, frontmatter } = page.data;
    const external = frontmatter.kind === 'external' ? frontmatter.external_url : undefined;
    const rendered = external ? undefined : await (await page.data.load()).render(components);

    return (
        <DocsPage toc={rendered?.toc}>
            <DocsTitle>{title}</DocsTitle>
            <DocsDescription>{description}</DocsDescription>
            <DocsBody>
                {external ? (
                    <p>
                        {title} publishes its own documentation:{' '}
                        <a href={external} target="_blank" rel="noreferrer">
                            open the {title} docs
                        </a>
                        .
                    </p>
                ) : (
                    rendered?.body
                )}
            </DocsBody>
        </DocsPage>
    );
};

export default DocsShellPage;
