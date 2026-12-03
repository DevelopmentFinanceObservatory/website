'use client';

import { buttonVariants } from 'fumadocs-ui/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from 'fumadocs-ui/components/ui/popover';
import type { ReactNode } from 'react';

import { useDocsCopy, type DocsCopyState } from './useDocsCopy';

import Icon from '@/components/atoms/Icon/Icon';
import { docsAssistants } from '@/lib/docs/layout/openIn';

const BUTTON = buttonVariants({
    variant: 'secondary',
    size: 'sm',
    className:
        'gap-2 border-(--color-net-mid) bg-transparent hover:bg-(--color-pointed) data-popup-open:bg-(--color-pointed)',
});

const OPEN_LABEL = 'Open this page in an assistant or as Markdown';

const fetchTwin = async (markdownUrl: string): Promise<string> => {
    const response = await fetch(markdownUrl);

    if (!response.ok) {
        throw new Error(`Failed to fetch ${markdownUrl}: ${response.status}`);
    }

    return response.text();
};

// The twin is fetched inside the ClipboardItem, so Safari keeps the click's
// permission to write while the request runs. A browser without
// ClipboardItem (Firefox before 127) writes the text once it arrives.
const copyMarkdown = async (markdownUrl: string): Promise<void> => {
    if (typeof ClipboardItem === 'undefined') {
        await navigator.clipboard.writeText(await fetchTwin(markdownUrl));

        return;
    }

    await navigator.clipboard.write([new ClipboardItem({ 'text/plain': fetchTwin(markdownUrl) })]);
};

const COPY_MARKDOWN_TEXT: Record<DocsCopyState, string> = {
    idle: 'Copy Markdown',
    copied: 'Copied Markdown',
    failed: 'Could not copy',
};

const ItemIcon = ({ name }: { name: 'copy' | 'check' | 'arrow-up-right' }) => (
    <span data-docs-icon aria-hidden="true" className="text-fd-muted-foreground">
        <Icon name={name} />
    </span>
);

const LinkItem = ({ href, children }: { href: string; children: ReactNode }) => (
    <a href={href} target="_blank" rel="noreferrer noopener">
        {children}
        <span className="ms-auto">
            <ItemIcon name="arrow-up-right" />
        </span>
    </a>
);

const CopyMarkdownItem = ({ markdownUrl }: { markdownUrl: string }) => {
    const [state, onClick] = useDocsCopy(() => copyMarkdown(markdownUrl), markdownUrl);

    return (
        <button type="button" onClick={onClick} aria-live="polite">
            <ItemIcon name={state === 'copied' ? 'check' : 'copy'} />
            {COPY_MARKDOWN_TEXT[state]}
        </button>
    );
};

const PROMPT_NOTE: Record<DocsCopyState, string> = {
    idle: 'Copies the prompt to paste',
    copied: 'Prompt copied: paste it into the chat',
    failed: 'Could not copy',
};

// Gemini takes no prompt in its URL (openIn.ts): the click copies the prompt
// and the link opens a new chat to paste it into.
const CopyAndOpenItem = ({
    href,
    prompt,
    name,
    twinUrl,
}: {
    href: string;
    prompt: string;
    name: string;
    twinUrl: string;
}) => {
    const [state, onClick] = useDocsCopy(() => navigator.clipboard.writeText(prompt), twinUrl);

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

/**
 * The page actions under a docs page's description: Copy Markdown, which
 * copies the page's Markdown twin, and Open, which hands the page to Claude,
 * ChatGPT or Gemini, copies its Markdown, or opens the twin. `twinUrl` is the
 * twin's absolute URL on the public site, which the assistants fetch.
 */
const DocsPageActions = ({
    markdownUrl,
    twinUrl,
    title,
}: {
    markdownUrl: string;
    twinUrl: string;
    title: string;
}) => {
    const [state, onCopy] = useDocsCopy(() => copyMarkdown(markdownUrl), markdownUrl);

    return (
        <div className="not-prose flex flex-wrap gap-2 border-b pb-5">
            <button type="button" className={BUTTON} onClick={onCopy} aria-live="polite">
                <ItemIcon name={state === 'copied' ? 'check' : 'copy'} />
                {COPY_MARKDOWN_TEXT[state]}
            </button>
            <Popover>
                <PopoverTrigger className={BUTTON} aria-label={OPEN_LABEL}>
                    Open
                    <span data-docs-icon aria-hidden="true" className="text-fd-muted-foreground">
                        <Icon name="chevron-down" />
                    </span>
                </PopoverTrigger>
                <PopoverContent
                    align="start"
                    id="docs-open-menu"
                    aria-label={OPEN_LABEL}
                    className="flex flex-col border-(--color-grid-line-light) bg-fd-popover font-[family-name:var(--font-outfit)]"
                >
                    {docsAssistants(twinUrl, title).map((assistant) =>
                        assistant.kind === 'link' ? (
                            <LinkItem key={assistant.name} href={assistant.href}>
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
                    <CopyMarkdownItem markdownUrl={markdownUrl} />
                    <LinkItem href={markdownUrl}>View as Markdown</LinkItem>
                </PopoverContent>
            </Popover>
        </div>
    );
};

export default DocsPageActions;
