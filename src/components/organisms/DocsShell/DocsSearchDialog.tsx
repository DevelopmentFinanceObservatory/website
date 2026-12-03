'use client';

import {
    SearchDialog,
    SearchDialogClose,
    SearchDialogContent,
    SearchDialogHeader,
    SearchDialogIcon,
    SearchDialogInput,
    SearchDialogList,
    SearchDialogOverlay,
} from 'fumadocs-ui/components/dialog/search';
import type { SharedProps } from 'fumadocs-ui/contexts/search';
import type { SortedResult } from 'fumadocs-core/search';
import { experimental_useSearch as useSearch } from 'fumadocs-core/search/client';

import type { DocsSearchResponse } from '@/lib/docs/search/handler';

/**
 * Fumadocs' search dialog over the site's docs search (GET /api/docs/search,
 * docs/development.md "Docs search"). Each hit is a row for its page or
 * heading, then a row for the passage it matched.
 */

const MAX_QUERY_LENGTH = 200;

const searchDocs = async (raw: string): Promise<SortedResult[]> => {
    const query = raw.trim().slice(0, MAX_QUERY_LENGTH);

    if (query === '') {
        return [];
    }

    const url = new URL('/api/docs/search', window.location.origin);

    url.searchParams.set('query', query);

    const response = await fetch(url);

    if (!response.ok) {
        throw new Error(`The docs search answered ${response.status}.`);
    }

    // The route's own response type (src/lib/docs/search/handler.ts).
    const { results } = (await response.json()) as DocsSearchResponse;

    return results.flatMap((result, index) => [
        {
            id: `${index}:title`,
            url: result.url,
            type: result.heading ? 'heading' : 'page',
            content: result.heading ? `${result.title} › ${result.heading}` : result.title,
            breadcrumbs: result.section ? [result.section] : undefined,
        },
        { id: `${index}:text`, url: result.url, type: 'text', content: result.excerpt },
    ]);
};

export const DocsSearchDialog = (props: SharedProps) => {
    const search = useSearch(searchDocs);

    return (
        <SearchDialog {...search} {...props}>
            <SearchDialogOverlay />
            <SearchDialogContent>
                <SearchDialogHeader>
                    <SearchDialogIcon />
                    <SearchDialogInput />
                    <SearchDialogClose />
                </SearchDialogHeader>
                <SearchDialogList />
            </SearchDialogContent>
        </SearchDialog>
    );
};
