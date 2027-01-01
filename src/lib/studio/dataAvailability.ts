/** The landing's "What data is available?" drawer reads its counts and its source list from two
 *  routes, and shows each when it arrives. A half whose read fails shows as empty and is read again
 *  the next time the drawer opens. */

import { type CatalogueCounts, formatCount, parseCatalogue } from '../search/catalogue.ts';
import { type PublisherOption, serializePublishers } from '../sources/search.ts';

export type Half<T> = { status: 'unread' | 'reading' | 'failed' } | { status: 'read'; value: T };

export const UNREAD = { status: 'unread' } as const satisfies Half<never>;
export const READING = { status: 'reading' } as const satisfies Half<never>;

/** A half on its way is left to arrive. */
export const needsRead = (half: Half<unknown>): boolean =>
    half.status === 'unread' || half.status === 'failed';

export const settledHalf = <T>(value: T | null): Half<T> =>
    value === null ? { status: 'failed' } : { status: 'read', value };

export const sourceDatasetCount = (count: number): string =>
    `${formatCount(count)} ${count === 1 ? 'dataset' : 'datasets'}`;

export const sourceHref = (source: PublisherOption): string =>
    `/data/sources?${new URLSearchParams({ publisher: serializePublishers([source.label])! })}`;

const isSource = (value: unknown): value is PublisherOption => {
    const source = value as Partial<PublisherOption> | null;

    return typeof source?.label === 'string' && typeof source.count === 'number';
};

export const parseSources = (body: unknown): PublisherOption[] | null => {
    const sources = (body as { sources?: unknown } | null)?.sources;

    return Array.isArray(sources) ? sources.filter(isSource) : null;
};

const fetchHalf = async <T>(
    path: string,
    parse: (body: unknown) => T | null,
    signal?: AbortSignal,
): Promise<T | null> => {
    try {
        const res = await fetch(path, { signal });

        return res.ok ? parse(await res.json()) : null;
    } catch {
        return null;
    }
};

/** The same `parseCatalogue` as on the server checks the body here, so a malformed one reads as no
 *  counts. */
export const fetchCounts = (signal?: AbortSignal): Promise<CatalogueCounts | null> =>
    fetchHalf(
        '/api/data-availability/counts',
        (body) => parseCatalogue(body)?.counts ?? null,
        signal,
    );

export const fetchSources = (signal?: AbortSignal): Promise<PublisherOption[] | null> =>
    fetchHalf('/api/data-availability/sources', parseSources, signal);
