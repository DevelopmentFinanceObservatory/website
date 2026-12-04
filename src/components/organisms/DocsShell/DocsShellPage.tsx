import { Callout } from 'fumadocs-ui/components/callout';
import { InlineTOC } from 'fumadocs-ui/components/inline-toc';
import { Tab, Tabs, TabsList, TabsTrigger } from 'fumadocs-ui/components/tabs';
import { DocsBody, DocsDescription, DocsPage, DocsTitle } from 'fumadocs-ui/layouts/docs/page';
import defaultMdxComponents from 'fumadocs-ui/mdx';
import {
    Children,
    isValidElement,
    type ComponentProps,
    type ComponentType,
    type ReactElement,
    type ReactNode,
} from 'react';

import DocsAddress from './DocsAddress';
import DocsChangelogEntry from './DocsChangelogEntry';
import DocsEssay from './DocsEssay';
import DocsPageActions from './DocsPageActions';
import { DocsPatternBlocks, DocsPatternEyebrow, DocsPatternList } from './DocsPattern';

import DocsMermaid from '@/components/organisms/Docs/DocsMermaid';
import { tabSetOf } from '@/lib/docs/source/blocks';
import { changelogEntryOf } from '@/lib/docs/source/changelog';
import { essayOf } from '@/lib/docs/source/essays';
import type { Pattern } from '@/lib/docs/source/patterns';
import type { DocsSourcePage } from '@/lib/docs/source/source';
import { twinHref } from '@/lib/docs/source/twin';
import { SITE_ORIGIN } from '@/lib/site';

/**
 * One corpus page in the Fumadocs page frame, as the page template draws it:
 * breadcrumb, title, description, then the page actions above a hairline;
 * the outline beside the body from 1280 px, and an "On this page" list above
 * the body below that; the body; then when the page last changed, and the
 * previous and next pages. A page that sets `template: essay` draws as an
 * essay (DocsEssay) instead, and one that sets `template: changelog-entry`
 * as a changelog entry (DocsChangelogEntry). A pattern (`pattern`) adds the
 * eyebrow over the title and its building blocks under the page actions; the
 * patterns index lists `patterns` after its body. A page whose template the
 * site does not know draws as a plain page.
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
// language, by name where the name differs from the fence's word.
const LANGUAGES: Record<string, string> = {
    sh: 'Shell',
    bash: 'Shell',
    shell: 'Shell',
    shellscript: 'Shell',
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

/** A page's body and outline, rendered with the shell's Markdown components,
 *  and `overrides` over them. */
export const renderShellPage = async (
    page: DocsSourcePage,
    overrides: Record<string, ComponentType<never>> = {},
) => (await page.data.load()).render({ ...components, ...overrides });

const UPDATED = new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
});

/** When the page last changed, from its `last_modified`; nothing when the
 *  corpus gives no date or one that does not parse. */
const LastUpdated = ({ value }: { value: string | undefined }) => {
    const date = value ? new Date(value) : undefined;

    if (!date || Number.isNaN(date.getTime())) {
        return null;
    }

    return (
        <p className="docs-updated">
            Last updated <time dateTime={date.toISOString()}>{UPDATED.format(date)}</time>
        </p>
    );
};

const DocsShellPage = async ({
    page,
    pattern,
    patterns,
}: {
    page: DocsSourcePage;
    pattern?: Pattern;
    patterns?: Pattern[];
}) => {
    const { title, description, frontmatter } = page.data;
    const external = frontmatter.kind === 'external' ? frontmatter.external_url : undefined;
    const rendered = external ? undefined : await renderShellPage(page);
    const toc = rendered?.toc ?? [];
    const markdownUrl = twinHref(page.slugs.join('/'));
    const essay = essayOf(page);
    const entry = changelogEntryOf(page);

    if (essay) {
        return (
            <DocsEssay
                essay={essay}
                body={rendered?.body}
                markdownUrl={markdownUrl}
                twinUrl={`${SITE_ORIGIN}${markdownUrl}`}
            />
        );
    }

    if (entry) {
        return (
            <DocsChangelogEntry
                entry={entry}
                body={rendered?.body}
                markdownUrl={markdownUrl}
                twinUrl={`${SITE_ORIGIN}${markdownUrl}`}
            />
        );
    }

    return (
        <DocsPage toc={toc} tableOfContentPopover={{ enabled: false }}>
            {pattern && <DocsPatternEyebrow pattern={pattern} />}
            <DocsTitle>{title}</DocsTitle>
            <DocsDescription>{description}</DocsDescription>
            <DocsPageActions
                markdownUrl={markdownUrl}
                twinUrl={`${SITE_ORIGIN}${markdownUrl}`}
                title={title}
            />
            {pattern && <DocsPatternBlocks blocks={pattern.blocks} />}
            {toc.length > 1 && (
                <InlineTOC items={toc} className="docs-inline-toc xl:hidden">
                    On this page
                </InlineTOC>
            )}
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
                {patterns && <DocsPatternList patterns={patterns} />}
            </DocsBody>
            <LastUpdated value={frontmatter.last_modified} />
        </DocsPage>
    );
};

export default DocsShellPage;
