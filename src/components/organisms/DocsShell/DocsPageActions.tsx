'use client';

import { Popover, PopoverContent, PopoverTrigger } from 'fumadocs-ui/components/ui/popover';
import type { ReactNode } from 'react';

import { trackDocsAction } from './docsEvents';
import { useDocsCopy, type DocsCopyState } from './useDocsCopy';

import Icon from '@/components/atoms/Icon/Icon';
import { docsAssistants } from '@/lib/docs/layout/openIn';
import type { DocsAction } from '@/lib/events/docsAction';

const GHOST =
    'inline-flex h-8 items-center gap-1.5 border border-(--color-net-mid) bg-transparent text-sm font-medium text-fd-foreground transition-colors duration-100 hover:bg-(--color-pointed) data-popup-open:bg-(--color-pointed)';
const BUTTON = `${GHOST} rounded-md px-2.5`;
const SPLIT_MAIN = `${GHOST} rounded-s-md px-2.5`;
const SPLIT_MENU = `${GHOST} -ms-px rounded-e-md px-1.5`;

const OPEN_LABEL = 'Open this page in an assistant or as Markdown';

const fetchTwin = async (markdownUrl: string): Promise<string> => {
    const response = await fetch(markdownUrl);

    if (!response.ok) {
        throw new Error(`Failed to fetch ${markdownUrl}: ${response.status}`);
    }

    return response.text();
};

// The twin is fetched inside the ClipboardItem, so Safari keeps the click's permission to write
// while the request runs. A browser without ClipboardItem (Firefox before 127) writes the text once
// it arrives.
const copyMarkdown = async (markdownUrl: string): Promise<void> => {
    if (typeof ClipboardItem === 'undefined') {
        await navigator.clipboard.writeText(await fetchTwin(markdownUrl));

        return;
    }

    await navigator.clipboard.write([new ClipboardItem({ 'text/plain': fetchTwin(markdownUrl) })]);
};

const COPY_PAGE_TEXT: Record<DocsCopyState, string> = {
    idle: 'Copy page',
    copied: 'Copied page',
    failed: 'Could not copy',
};

const ItemIcon = ({ name }: { name: 'copy' | 'check' | 'arrow-up-right' }) => (
    <span data-docs-icon aria-hidden="true" className="text-fd-muted-foreground">
        <Icon name={name} />
    </span>
);

const LinkItem = ({
    href,
    action,
    children,
}: {
    href: string;
    action: DocsAction;
    children: ReactNode;
}) => (
    <a
        href={href}
        target="_blank"
        rel="noreferrer noopener"
        onClick={() => trackDocsAction(action)}
    >
        {children}
        <span className="ms-auto">
            <ItemIcon name="arrow-up-right" />
        </span>
    </a>
);

const PROMPT_NOTE: Record<DocsCopyState, string> = {
    idle: 'Copies the prompt to paste',
    copied: 'Prompt copied: paste it into the chat',
    failed: 'Could not copy',
};

// Gemini takes no prompt in its URL (`openIn.ts`), so the click copies the prompt and the link
// opens a new chat to paste it into.
const CopyAndOpenItem = ({
    href,
    prompt,
    name,
    twinUrl,
}: {
    href: string;
    prompt: string;
    name: 'Gemini';
    twinUrl: string;
}) => {
    const [state, onClick] = useDocsCopy(() => navigator.clipboard.writeText(prompt), twinUrl, {
        action: 'open_assistant',
        assistant: name,
    });

    return (
        <a href={href} target="_blank" rel="noreferrer noopener" onClick={onClick}>
            <span className="flex flex-col">
                <span>Open in {name}</span>
                <span className="text-xs text-fd-muted-foreground" aria-live="polite">
                    {PROMPT_NOTE[state]}
                </span>
            </span>
            <span className="ms-auto">
                <ItemIcon name="arrow-up-right" />
            </span>
        </a>
    );
};

/** The title row of a docs page: `lead` (the page's h1), then the page actions. `twinUrl` is the
 *  absolute URL of the page's Markdown twin on the public site, since the assistants fetch it.
 *  `feedUrl` adds a button that opens the page's feed. */
const DocsPageActions = ({
    markdownUrl,
    twinUrl,
    title,
    feedUrl,
    lead,
}: {
    markdownUrl: string;
    twinUrl: string;
    title: string;
    feedUrl?: string;
    lead?: ReactNode;
}) => {
    const [state, onCopy] = useDocsCopy(() => copyMarkdown(markdownUrl), markdownUrl, {
        action: 'copy_page',
    });

    return (
        <div className="docs-page-head not-prose">
            {lead}
            <div className="docs-page-actions">
                <div role="group" aria-label="Page actions" className="flex">
                    <button
                        type="button"
                        className={SPLIT_MAIN}
                        onClick={onCopy}
                        aria-live="polite"
                    >
                        <ItemIcon name={state === 'copied' ? 'check' : 'copy'} />
                        {COPY_PAGE_TEXT[state]}
                    </button>
                    <Popover>
                        <PopoverTrigger className={SPLIT_MENU} aria-label={OPEN_LABEL}>
                            <span
                                data-docs-icon
                                aria-hidden="true"
                                className="text-fd-muted-foreground"
                            >
                                <Icon name="chevron-down" />
                            </span>
                        </PopoverTrigger>
                        <PopoverContent
                            align="end"
                            id="docs-open-menu"
                            aria-label={OPEN_LABEL}
                            className="flex flex-col border-(--color-grid-line-light) bg-fd-popover font-[family-name:var(--font-outfit)]"
                        >
                            {docsAssistants(twinUrl, title).map((assistant) =>
                                assistant.kind === 'link' ? (
                                    <LinkItem
                                        key={assistant.name}
                                        href={assistant.href}
                                        action={{
                                            action: 'open_assistant',
                                            assistant: assistant.name,
                                        }}
                                    >
                                        Open in {assistant.name}
                                    </LinkItem>
                                ) : (
                                    <CopyAndOpenItem
                                        key={assistant.name}
                                        href={assistant.href}
                                        prompt={assistant.prompt}
                                        name={assistant.name}
                                        twinUrl={twinUrl}
                                    />
                                ),
                            )}
                            <hr className="my-1 border-(--color-grid-line-light)" />
                            <LinkItem href={markdownUrl} action={{ action: 'view_markdown' }}>
                                View as Markdown
                            </LinkItem>
                        </PopoverContent>
                    </Popover>
                </div>
                {feedUrl && (
                    <a
                        href={feedUrl}
                        className={BUTTON}
                        onClick={() => trackDocsAction({ action: 'rss' })}
                    >
                        RSS feed
                    </a>
                )}
            </div>
        </div>
    );
};

export default DocsPageActions;
