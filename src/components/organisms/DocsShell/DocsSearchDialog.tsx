'use client';

import { Fragment, useCallback, useState, type ReactNode } from 'react';
import {
    SearchDialog,
    SearchDialogClose,
    SearchDialogContent,
    SearchDialogHeader,
    SearchDialogIcon,
    SearchDialogInput,
    SearchDialogList,
    SearchDialogListItem,
    SearchDialogOverlay,
} from 'fumadocs-ui/components/dialog/search';
import type { SharedProps } from 'fumadocs-ui/contexts/search';
import type { SortedResult } from 'fumadocs-core/search';
import { experimental_useSearch as useSearch } from 'fumadocs-core/search/client';

import type { DocsSearchResponse } from '@/lib/docs/search/handler';
import { matchRanges } from '@/lib/docs/search/text';

/**
 * Fumadocs' search dialog over the site's docs search (GET /api/docs/search,
 * docs/development.md "Docs search"). A page is a row, and its matched
 * sections follow it: each shows the heading path and a short excerpt with
 * the matched words marked. Every row opens its URL on Enter or click.
 */

const MAX_QUERY_LENGTH = 200;

/** A failed search: the query it ran for, as the search hook holds it, and the words for the reader. */
type Failure = { query: string; text: string };
const RETRY_FALLBACK_SECONDS = 30;

/** Why the last search gave no results, in words for the reader. */
const failureText = (response: Response | undefined): string => {
    if (!response) {
        return 'The docs search could not be reached. Check your connection and try again.';
    }

    if (response.status === 429) {
        const seconds = Number(response.headers.get('Retry-After')) || RETRY_FALLBACK_SECONDS;

        return `You have searched too often. Try again in ${seconds} ${seconds === 1 ? 'second' : 'seconds'}.`;
    }

    return `The docs search failed with status ${response.status}. Try again in a moment.`;
};

/** `text` with the words of `query` it holds in <mark>. */
const Marked = ({ text, query }: { text: string; query: string }): ReactNode => {
    const parts: ReactNode[] = [];
    let from = 0;

    for (const [start, end] of matchRanges(text, query)) {
        parts.push(
            text.slice(from, start),
            <mark
                key={start}
                className="rounded-sm bg-transparent font-semibold text-inherit underline decoration-(--color-sage-dark) decoration-2 underline-offset-2"
            >
                {text.slice(start, end)}
            </mark>,
        );
        from = end;
    }

    parts.push(text.slice(from));

    return parts.map((part, index) => <Fragment key={index}>{part}</Fragment>);
};

export const DocsSearchDialog = (props: SharedProps) => {
    const [failure, setFailure] = useState<Failure | null>(null);
    const run = useCallback(async (raw: string): Promise<SortedResult[]> => {
        const query = raw.trim().slice(0, MAX_QUERY_LENGTH);
        const fail = (text: string): SortedResult[] => {
            setFailure({ query: raw, text });

            return [];
        };

        setFailure((previous) => (previous?.query === raw ? null : previous));

        if (query === '') {
            return [];
        }

        const url = new URL('/api/docs/search', window.location.origin);

        url.searchParams.set('query', query);

        let response: Response;

        try {
            response = await fetch(url);
        } catch {
            return fail(failureText(undefined));
        }

        if (!response.ok) {
            return fail(failureText(response));
        }

        // The route's own response type (src/lib/docs/search/handler.ts).
        const { results } = (await response.json()) as DocsSearchResponse;

        return results.flatMap((result, index): SortedResult[] => [
            {
                id: `${index}`,
                url: result.url.replace(/#.*$/, ''),
                type: 'page',
                content: result.title,
                breadcrumbs: result.section ? [result.section] : undefined,
            },
            ...result.sections.map((section, at): SortedResult => ({
                id: `${index}:${at}`,
                url: section.url,
                type: 'text',
                content: section.excerpt,
                breadcrumbs: section.path,
            })),
        ]);
    }, []);
    const search = useSearch(run);
    const query = search.data?.query ?? search.search.trim();
    const answered = search.data?.query.trim() ?? '';
    const failureMessage = failure?.query === search.data?.query ? failure?.text : undefined;

    return (
        <SearchDialog {...search} {...props}>
            <SearchDialogOverlay />
            <SearchDialogContent>
                <SearchDialogHeader>
                    <SearchDialogIcon />
                    <SearchDialogInput />
                    <SearchDialogClose />
                </SearchDialogHeader>
                <SearchDialogList
                    Empty={() =>
                        search.isLoading || search.search.trim() === '' ? null : (
                            <div role="status" className="px-4 py-10 text-center text-sm">
                                {failureMessage ? (
                                    <p>{failureMessage}</p>
                                ) : (
                                    <>
                                        <p>No docs match &ldquo;{answered}&rdquo;.</p>
                                        <p className="mt-2 text-fd-muted-foreground">
                                            Try other words.
                                        </p>
                                    </>
                                )}
                            </div>
                        )
                    }
                    Item={({ item, ...rest }) =>
                        item.type === 'action' ? (
                            <SearchDialogListItem item={item} {...rest} />
                        ) : (
                            <SearchDialogListItem item={item} {...rest}>
                                {item.type === 'page' ? (
                                    <>
                                        <div className="text-xs text-fd-muted-foreground empty:hidden">
                                            {item.breadcrumbs?.join(' › ')}
                                        </div>
                                        <div className="font-medium">{item.content}</div>
                                    </>
                                ) : (
                                    <div className="min-w-0 ps-4">
                                        <div className="text-xs font-medium text-fd-muted-foreground empty:hidden">
                                            {item.breadcrumbs?.join(' › ')}
                                        </div>
                                        <div className="text-fd-popover-foreground/80">
                                            {typeof item.content === 'string' ? (
                                                <Marked text={item.content} query={query} />
                                            ) : (
                                                item.content
                                            )}
                                        </div>
                                    </div>
                                )}
                            </SearchDialogListItem>
                        )
                    }
                />
            </SearchDialogContent>
        </SearchDialog>
    );
};
