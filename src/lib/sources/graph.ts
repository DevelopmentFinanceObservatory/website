/**
 * The Sources pages' data, straight from the graph API.
 *
 * The catalogue (`GET /api/graph/sources`) is the list: each publisher, the
 * Data Commons that serves it, and the Datasets admitted under it. Every
 * Dataset is a card, and its catalogue row carries what the card shows, so
 * the index page makes one read. The documentation door
 * (`GET /api/graph/documentation/{dcid}`) fills the detail page. Nothing is
 * curated on our side. The catalogue is the platform's own reviewed registry,
 * and whichever Datasets it admits are the ones the page shows.
 *
 * Server-only. Every read is cached for an hour, so a page reaches the graph
 * at most once an hour however many people open it. The cache keeps no
 * failed read and does not merge concurrent misses, so `loadSources` (called
 * by the drawer, /data/sources and the sitemap) shares one read between
 * concurrent callers and remembers a failure for FAILURE_TTL_MS. While the
 * graph is down, the API sees one catalogue read every 15 s per server instance.
 */

import type { ProblemDetails } from '@developmentfinance/client/wire';
import { unstable_cache } from 'next/cache.js';
import { cache } from 'react';

import { apisCall } from '../apis/call.ts';
import { apisFetch } from '../apisAuth.ts';
import { asRecord } from '../asRecord.ts';
import { boundedLookup } from '../events/boundedLookup.ts';
import { sourceOriginLine } from '../dataCommons.ts';
import { GRAPH_NODES_PATH, graphNodeDetailPath, graphV2Enabled } from '../graph/v2Paths.ts';
import { searchApiBase } from '../searchApi.ts';
import type {
    DatasetEntry,
    DocumentErrorEntry,
    SourceCatalogue,
    SourceCatalogueEntry,
    SourceDocumentation,
    VersionHistoryEntry,
} from '../graph/wire.ts';
import type { DataCommonsRef } from '../search/types.ts';

import { cleanDcid, httpOnly } from './url.ts';

// Source metadata changes on a data refresh, not on a page view.
const REVALIDATE_SECONDS = 3600;

// The API gives up on a graph read after 10 s (GRAPH_NODE_TIMEOUT_SECONDS).
// The extra 5 s leaves room for its 504 to arrive before the client cuts the
// read.
const READ_TIMEOUT_MS = 15_000;

// A 503 or 504 from the API is usually transient: a cold start or a slow
// upstream. An instant re-read meets the same answer.
const RETRY_DELAY_MS = 1000;

const FAILURE_TTL_MS = 15_000;

// How long a source page waits on the catalogue for its canonical reference,
// as the Library page waits on its tables. The read runs on past it and
// fills the cache for the next request.
const DATASET_REF_DEADLINE_MS = 1_500;

/** One catalogue read: the cards, and the Dataset each Dataset and
 *  Provenance ref belongs to. */
type Catalogue = { cards: SourceCard[]; datasetRefs: ReadonlyMap<string, string> };

// The last failed catalogue read and when it happened. A read only goes out
// once FAILURE_TTL_MS has passed since then, so nothing needs to clear it.
let catalogueFailure: { error: unknown; at: number } | null = null;

// The catalogue read under way, which concurrent callers share.
let catalogueRead: Promise<Catalogue> | null = null;

/** One card's chip. `href` turns it into a link; the list order IS the
 *  display order, so every card reads the same way. */
export type SourceChip = {
    kind: 'licence' | 'currency' | 'coverage' | 'scripts';
    label: string;
    href?: string;
};

/** One Dataset in a catalogue entry, with the facts its card shows. A
 *  provenance with no Dataset forms its own row, keyed and labelled by
 *  itself. */
export type SourceDataset = DatasetEntry;

export type { SourceCatalogueEntry };

export type SourceCard = {
    /** the Dataset's dcid (a provenance's, for one with no Dataset), which
     *  identifies the card and keys the detail page */
    id: string;
    title: string;
    /** the publisher's dcid */
    family: string;
    publisher: string | null;
    /** where the data comes from: the Observatory's own import (`dfo`) or
     *  the Data Commons that delivered it, the Sources page's provenance
     *  (see search.ts) */
    dataCommons: DataCommonsRef;
    /** the org line: "World Bank via Data Commons by Google", "OECD via
     *  DFO", or "via UN System Data Commons" alone when the card's Dataset is
     *  the publisher's own node (see sourceOriginLine) */
    origin: string | null;
    description: string | null;
    chips: SourceChip[];
    /** the publisher's own page, when the graph holds a usable one */
    href: string | null;
    /** `stub` = identity only, the condition a good share of the graph's
     *  sources are in; the card drops to its short form rather than
     *  rendering empty fields. */
    tier: 'full' | 'stub';
};

/** Keep a Changelog's six kinds; the door serves only these. */
export type ChangeKind = VersionHistoryEntry['changes'][number]['kind'];

/** One release: its title and date, and its changes, each a kind and a
 *  Markdown note. */
export type SourceRelease = VersionHistoryEntry;

/** A member of the document the platform could not read: which one, the
 *  line in the stored text when it has one, and why. The page shows one
 *  notice when any exist and does not render the entries. */
export type DocumentError = DocumentErrorEntry;

/** The documentation door's answer: ten members, every one always present
 *  (absent data is null / [], never ""), plus `gaps` naming what is empty.
 *  `methodology.description`, each of `data_notes`, each step's
 *  `description` and each change's `note` are CommonMark Markdown; every
 *  other string is plain text. */
export type SourceDoc = SourceDocumentation;

// A transient upstream or cold-start 503/504 from the API, which the read retries.
const TRANSIENT_STATUSES = new Set([503, 504]);

class UncacheableGraphBody extends Error {
    readonly body: unknown;

    constructor(body: unknown) {
        super('The Graph response cannot be cached.');
        this.body = body;
    }
}

/** A graph answer other than 200, thrown so `unstable_cache` stores nothing. */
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
 * One graph read, cached for REVALIDATE_SECONDS under its path. Only a 200
 * body is stored. Any other answer is thrown as a GraphAnswer, and a throw
 * leaves the cache untouched, so a 404 or a 503 is read again next time.
 *
 * The cache sits around the call because Next's fetch cache keys on the
 * request headers, and the apis token (apisAuth.ts) changes at every refresh,
 * which would store a fresh copy of each read per token. The fetch itself is
 * `no-store`. Its timeout signal also opts it out of Next's per-render
 * request dedupe, which would otherwise replay the first 503 to the retry.
 */
const fetchGraphRead = async (path: string): Promise<unknown> => {
    const route = path.startsWith('/') ? path : `/api/graph/${path}`;
    const res = await apisCall(apisFetch, `${searchApiBase()}${route}`, {
        cache: 'no-store',
        ...(route.startsWith('/v2/') && { redirect: 'error' }),
        signal: AbortSignal.timeout(READ_TIMEOUT_MS),
    });

    if (res.status !== 200) {
        const body = (await res.json().catch(() => null)) as Partial<ProblemDetails> | null;

        throw new GraphAnswer(res.status, body?.code);
    }

    const body: unknown = await res.json();

    if (route.startsWith('/v2/') && res.headers.get('cache-control')?.includes('no-store')) {
        throw new UncacheableGraphBody(body);
    }

    return body;
};

const cachedGraphRead = unstable_cache(fetchGraphRead, ['sources-graph-read'], {
    revalidate: REVALIDATE_SECONDS,
});

/**
 * One graph read. A 4xx answer returns null: 404 `node_not_held` is this
 * deployment not holding the node, 404 `not_found` is a bad dcid (a defect
 * on our side, so it gets a log line), and 400 is a node that is not a
 * source. A 5xx answer or a failed request throws, so a transient failure
 * surfaces as an error and only a true absence renders as a missing source.
 * `retries` re-reads after a 503 or 504, once `RETRY_DELAY_MS` has passed,
 * before that throw.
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

        if (error.status >= 500) {
            throw new Error(`sources: the graph answered "${path}" with HTTP ${error.status}`);
        }

        if (error.status === 404 && error.code === 'not_found') {
            console.error(`sources: the graph rejects "${path}" as unknown`);
        }

        return null;
    }
};

/**
 * A catalogue Dataset, as a card under its entry's publisher. Chips keep a
 * fixed order (licence, update cadence, years covered), and a Dataset with
 * nothing to say for one of them omits it.
 */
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
        // The graph's name for the Dataset, as the API serves it.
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

// Cache the completed walk. A cached page cursor could name a release the API has replaced.
const readV2Catalogue = unstable_cache(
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
    const entries = graphV2Enabled()
        ? await readV2Catalogue()
        : ((await readGraph<SourceCatalogue>('sources', { retries: 1 }))?.sources ?? []);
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

/** The catalogue read every caller shares: one read in flight at a time,
 *  and for FAILURE_TTL_MS after a failure the same error without reading. */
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

/** Every Dataset the platform publishes, as cards, in the catalogue's order.
 *  Safe to call from a server component. Throws when the read fails, and
 *  for FAILURE_TTL_MS after that rethrows the same error without reading. */
export const loadSources = async (): Promise<SourceCard[]> => (await loadCatalogue()).cards;

/**
 * The catalogue Dataset whose page documents `dcid`: the Dataset itself, or
 * the Dataset holding it when it is one of its Provenances. The
 * documentation door answers a Provenance with its Dataset's document, so
 * both addresses show one page, and this is its canonical reference, the
 * one the sitemap lists. It reads the catalogue `loadSources` shares and
 * waits DATASET_REF_DEADLINE_MS for it. A ref the catalogue does not hold
 * gives null, and so do a failed catalogue read and one past the deadline,
 * and the page renders without a canonical link or Dataset block. Memoised
 * per server request.
 */
export const loadDatasetRef = cache(async (dcid: string): Promise<string | null> =>
    boundedLookup(
        async () => (await loadCatalogue()).datasetRefs.get(cleanDcid(dcid)) ?? null,
        null,
        'sources: the canonical reference',
        DATASET_REF_DEADLINE_MS,
    ),
);

// A segment that would change where the request goes once it sits in the URL
// path: empty, a dot segment, or one holding a query, fragment, escape or
// backslash character.
const UNSAFE_SEGMENT = /^\.{0,2}$|[?#%\\]/;

/** The documentation path for a dcid, each segment percent-encoded; null
 *  when a segment could redirect the read to another API path. */
const documentationPath = (dcid: string): string | null => {
    const segments = cleanDcid(dcid).split('/');

    return segments.some((segment) => UNSAFE_SEGMENT.test(segment))
        ? null
        : `documentation/${segments.map(encodeURIComponent).join('/')}`;
};

/** One source's documentation, for the detail page; null when the graph
 *  holds no such source or the dcid is not a well-formed path. Memoised per
 *  server request, so the page and its generateMetadata share one read. The
 *  hourly cache stores only a 200 answer, so without this a 404 or a failure
 *  is read twice. */
export const loadSourceDoc = cache(async (dcid: string): Promise<SourceDoc | null> => {
    const path = documentationPath(dcid);

    if (!path) {
        return null;
    }

    // `document_errors` is the one member an older or rolled-back API (or a
    // cached answer from before it existed) leaves out; the page reads its length.
    let doc: (Omit<SourceDoc, 'document_errors'> & Partial<SourceDoc>) | null;

    if (graphV2Enabled()) {
        const detail = asRecord(await readGraph<unknown>(graphNodeDetailPath(cleanDcid(dcid))));
        const documentation = asRecord(detail?.documentation);

        if (detail?.id === cleanDcid(dcid) && documentation && asRecord(documentation.details)) {
            // /v2 names the licence member `licence`; the page reads the documentation door's name.
            const { licence, ...documented } = documentation;

            doc = { ...documented, license: licence } as SourceDoc;
        } else {
            doc = null;
        }
    } else {
        doc = await readGraph<Omit<SourceDoc, 'document_errors'> & Partial<SourceDoc>>(path);
    }

    return doc && { ...doc, document_errors: doc.document_errors ?? [] };
});
