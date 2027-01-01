/**
 * The Sources pages' data, straight from the graph API. Nothing is curated here: the page shows
 * whichever Datasets the platform's reviewed registry admits.
 * Server-only. The cache keeps no failed read and does not merge concurrent misses, so the
 * catalogue loader shares one read between concurrent callers and remembers a failure for
 * `FAILURE_TTL_MS`.
 */

import { unstable_cache } from 'next/cache.js';
import { cache } from 'react';

import { apisCall } from '../apis/call.ts';
import { apisSiteFetch } from '../apisAuth.ts';
import { asRecord } from '../asRecord.ts';
import { boundedLookup } from '../events/boundedLookup.ts';
import { sourceOriginLine } from '../dataCommons.ts';
import { GRAPH_NODES_PATH, graphNodeDetailPath } from '../graph/v2Paths.ts';
import { searchApiBase } from '../searchApi.ts';
import type {
    DatasetEntry,
    SourceCatalogueEntry,
    SourceDocumentation,
    VersionHistoryEntry,
} from '../graph/wire.ts';
import type { DataCommonsRef } from '../search/types.ts';
import type { ProblemDetails } from '../search/v1Wire.ts';

import { cleanDcid, httpOnly } from './url.ts';

// Source metadata changes on a data refresh, not on a page view.
const REVALIDATE_SECONDS = 3600;

// The API gives up on a graph read after 10 s (`GRAPH_NODE_TIMEOUT_SECONDS`). The extra 5 s lets
// its 504 arrive first.
const READ_TIMEOUT_MS = 15_000;

// A 429, 503 or 504 is usually transient, and an instant re-read meets the same answer.
const RETRY_DELAY_MS = 1000;

const FAILURE_TTL_MS = 15_000;

// How long a source page waits for its canonical reference. The read runs on past it and fills the
// cache for the next request.
const DATASET_REF_DEADLINE_MS = 1_500;

type Catalogue = { cards: SourceCard[]; datasetRefs: ReadonlyMap<string, string> };

// A read goes out only once `FAILURE_TTL_MS` has passed since `at`, so nothing needs to clear this.
let catalogueFailure: { error: unknown; at: number } | null = null;

let catalogueRead: Promise<Catalogue> | null = null;

export type SourceChip = {
    kind: 'licence' | 'currency' | 'coverage' | 'scripts';
    label: string;
    href?: string;
};

/** A provenance with no Dataset forms its own row, keyed and labelled by itself. */
export type SourceDataset = DatasetEntry;

export type SourceCard = {
    id: string;
    title: string;
    family: string;
    publisher: string | null;
    dataCommons: DataCommonsRef;
    origin: string | null;
    description: string | null;
    chips: SourceChip[];
    href: string | null;
    /** `stub` means identity only, as for many of the graph's sources. The card then takes its
     *  short form instead of showing empty fields. */
    tier: 'full' | 'stub';
};

/** Keep a Changelog's six kinds. */
export type ChangeKind = VersionHistoryEntry['changes'][number]['kind'];

export type SourceRelease = VersionHistoryEntry;

/** Every member is always present: absent data is null or [], never "". `methodology.description`,
 *  each of `data_notes`, each step's `description` and each change's `note` are CommonMark, and
 *  every other string is plain text. */
export type SourceDoc = SourceDocumentation;

const TRANSIENT_STATUSES = new Set([429, 503, 504]);

const REFUSED_STATUSES = new Set([401, 403]);

class UncacheableGraphBody extends Error {
    readonly body: unknown;

    constructor(body: unknown) {
        super('The Graph response cannot be cached.');
        this.body = body;
    }
}

class GraphAnswer extends Error {
    readonly status: number;
    readonly code: string | undefined;

    constructor(status: number, code: string | undefined) {
        super(`graph answered HTTP ${status}`);
        this.status = status;
        this.code = code;
    }
}

/**
 * One graph read, cached under its path. Only a 200 body is stored.
 * Next's fetch cache keys on the request headers, and the apis token changes at every refresh, so
 * the cache is around the call and the fetch is `no-store`. The timeout signal also opts the fetch
 * out of Next's per-render request dedupe, which would otherwise replay the first 503 to the retry.
 */
const fetchGraphRead = async (path: string): Promise<unknown> => {
    const res = await apisCall(apisSiteFetch, `${searchApiBase()}${path}`, {
        cache: 'no-store',
        redirect: 'error',
        signal: AbortSignal.timeout(READ_TIMEOUT_MS),
    });

    if (res.status !== 200) {
        const body = (await res.json().catch(() => null)) as Partial<ProblemDetails> | null;

        throw new GraphAnswer(res.status, body?.code);
    }

    const body: unknown = await res.json();

    if (res.headers.get('cache-control')?.includes('no-store')) {
        throw new UncacheableGraphBody(body);
    }

    return body;
};

const cachedGraphRead = unstable_cache(fetchGraphRead, ['sources-graph-read'], {
    revalidate: REVALIDATE_SECONDS,
});

/** Null for a 4xx other than 401, 403 and 429: the graph does not have the node, the dcid is bad (a
 *  defect here, so it is logged), or the node is not a source. Any other failure throws, so only a
 *  true absence renders as a missing source. `retries` re-reads after one of `TRANSIENT_STATUSES`.
 */
const readGraph = async <T>(
    path: string,
    { retries = 0, cached = true } = {},
): Promise<T | null> => {
    try {
        return (await (cached ? cachedGraphRead(path) : fetchGraphRead(path))) as T;
    } catch (error) {
        if (error instanceof UncacheableGraphBody) return error.body as T;
        if (!(error instanceof GraphAnswer)) {
            throw new Error(`sources: the graph read "${path}" failed`, { cause: error });
        }

        if (TRANSIENT_STATUSES.has(error.status) && retries > 0) {
            await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));

            return readGraph<T>(path, { retries: retries - 1, cached });
        }

        if (
            error.status >= 500 ||
            TRANSIENT_STATUSES.has(error.status) ||
            REFUSED_STATUSES.has(error.status)
        ) {
            throw new Error(`sources: the graph answered "${path}" with HTTP ${error.status}`);
        }

        if (error.status === 404 && error.code === 'not_found') {
            console.error(`sources: the graph rejects "${path}" as unknown`);
        }

        return null;
    }
};

/** Chips keep a fixed order (licence, update cadence, years covered). */
export const toCard = (entry: SourceCatalogueEntry, dataset: SourceDataset): SourceCard => {
    const chips: SourceChip[] = [];

    if (dataset.license_type) {
        chips.push({ kind: 'licence', label: dataset.license_type });
    }

    if (dataset.update_cadence) {
        chips.push({ kind: 'currency', label: dataset.update_cadence });
    }

    if (dataset.years_covered) {
        chips.push({ kind: 'coverage', label: dataset.years_covered });
    }

    const description = dataset.description ?? null;

    return {
        id: dataset.ref,
        title: dataset.label,
        family: entry.source.ref,
        publisher: entry.source.label,
        dataCommons: entry.data_commons,
        origin: sourceOriginLine(dataset.ref, entry.source, entry.data_commons, dataset.label),
        description,
        chips,
        href: httpOnly(dataset.source_url) ?? null,
        tier: description ? 'full' : 'stub',
    };
};

const readSourceEntry = (value: unknown): SourceCatalogueEntry => {
    const entry = asRecord(value);
    const source = asRecord(entry?.source);
    const commons = asRecord(entry?.data_commons);

    if (
        !entry ||
        typeof source?.ref !== 'string' ||
        typeof source.label !== 'string' ||
        typeof commons?.label !== 'string' ||
        (commons.id !== 'dfo' && commons.id !== 'base' && commons.id !== 'un_system') ||
        !Array.isArray(entry.datasets) ||
        !Array.isArray(entry.exclusions) ||
        entry.datasets.some((item: unknown) => {
            const row = asRecord(item);

            return (
                typeof row?.ref !== 'string' ||
                typeof row.label !== 'string' ||
                !Array.isArray(row.provenances) ||
                row.provenances.some(
                    (provenance: unknown) => typeof asRecord(provenance)?.ref !== 'string',
                )
            );
        })
    ) {
        throw new Error('The graph answered an invalid source catalogue entry.');
    }

    return entry as SourceCatalogueEntry;
};

// Caches the completed walk. A cached page cursor could name a release the API has replaced.
const readSourceEntries = unstable_cache(
    async (): Promise<SourceCatalogueEntry[]> => {
        const entries: SourceCatalogueEntry[] = [];
        const tokens = new Set<string>();
        const query = new URLSearchParams({ kind: 'source', page_size: '100' });

        for (;;) {
            const page = asRecord(
                await readGraph<unknown>(`${GRAPH_NODES_PATH}?${query}`, {
                    retries: 1,
                    cached: false,
                }),
            );

            if (page?.kind !== 'source' || !Array.isArray(page.items)) {
                throw new Error('The graph answered an invalid source catalogue page.');
            }

            entries.push(
                ...page.items.map((row: unknown) => readSourceEntry(asRecord(row)?.catalogue)),
            );
            const token = page.next_page_token;

            if (token === undefined) return entries;

            if (typeof token !== 'string' || token === '' || tokens.has(token)) {
                throw new Error('The graph source catalogue did not advance.');
            }

            tokens.add(token);
            query.set('page_token', token);
        }
    },
    ['sources-v2-catalogue'],
    { revalidate: REVALIDATE_SECONDS },
);

const readCatalogue = async (): Promise<Catalogue> => {
    const entries = await readSourceEntries();
    const datasetRefs = new Map<string, string>();

    for (const dataset of entries.flatMap((entry) => entry.datasets)) {
        datasetRefs.set(dataset.ref, dataset.ref);

        for (const provenance of dataset.provenances) {
            datasetRefs.set(provenance.ref, dataset.ref);
        }
    }

    return {
        cards: entries.flatMap((entry) => entry.datasets.map((dataset) => toCard(entry, dataset))),
        datasetRefs,
    };
};

const loadCatalogue = async (): Promise<Catalogue> => {
    if (catalogueFailure && Date.now() - catalogueFailure.at < FAILURE_TTL_MS) {
        throw catalogueFailure.error;
    }

    catalogueRead ??= readCatalogue()
        .catch((error: unknown) => {
            catalogueFailure = { error, at: Date.now() };

            throw error;
        })
        .finally(() => {
            catalogueRead = null;
        });

    return catalogueRead;
};

/** Every Dataset the platform publishes, in the catalogue's order. Throws when the read fails, and
 *  for `FAILURE_TTL_MS` after that rethrows the same error without reading. */
export const loadSources = async (): Promise<SourceCard[]> => (await loadCatalogue()).cards;

/** The canonical reference of `dcid`: the Dataset itself, or the Dataset of a Provenance, which the
 *  graph answers with the same documentation. Null for a ref outside the catalogue, a failed read
 *  or one past the deadline, and the page then renders without a canonical link or Dataset block.
 */
export const loadDatasetRef = cache(async (dcid: string): Promise<string | null> =>
    boundedLookup(
        async () => (await loadCatalogue()).datasetRefs.get(cleanDcid(dcid)) ?? null,
        null,
        'sources: the canonical reference',
        DATASET_REF_DEADLINE_MS,
    ),
);

// A dcid no graph node can have, which reaches the page from its URL: an empty or dot segment, or
// one with a query, fragment, escape or backslash character.
const UNSAFE_SEGMENT = /^\.{0,2}$|[?#%\\]/;

/** Null when the graph has no such source or the dcid is malformed. Memoised per request, so the
 *  page and its `generateMetadata` share one read even of a 404 or a failure, which the hourly
 *  cache does not store. */
export const loadSourceDoc = cache(async (dcid: string): Promise<SourceDoc | null> => {
    const id = cleanDcid(dcid);

    if (id.split('/').some((segment) => UNSAFE_SEGMENT.test(segment))) {
        return null;
    }

    const detail = asRecord(await readGraph<unknown>(graphNodeDetailPath(id)));
    const documentation = asRecord(detail?.documentation);

    if (detail?.id !== id || !documentation || !asRecord(documentation.details)) {
        return null;
    }

    // `/v2` names the member `licence`, and the page reads `license`.
    const { licence, ...documented } = documentation;
    // An older answer in the cache may lack `document_errors`, whose length the page reads.
    const doc = { ...documented, license: licence } as Omit<SourceDoc, 'document_errors'> &
        Partial<SourceDoc>;

    return { ...doc, document_errors: doc.document_errors ?? [] };
});
