/**
 * The values each data card (a chart, table or key number) of a Library
 * artifact draws, for the artifact page's own HTML (a lead, source line,
 * table and schema.org `Dataset` block per card, each where the card has
 * one) and its CSV route (`/library/<slug>/data.csv`).
 *
 * Two kinds of cache entry hold what dfo-apis serves, both under the share's
 * tag (`libraryShareTag`), which a take-down or a switch to snapshot made
 * through the site expires:
 *
 * - the share's cards (`cachedShareCards`), per share, for
 *   `REVALIDATE_SECONDS`;
 * - each card's load (`cachedCardLoad`), per share, slot, card and frame,
 *   for five minutes. A snapshot's card is keyed by the frame its record
 *   pins and a live card by `live`, so a snapshot never reads a live entry.
 *   A pinned CSV request reads the entry of the frame and card its link
 *   names, with a read that names both to dfo-apis.
 *
 * The page draws each table from its card's load, and links to the CSV
 * pinned to the card and frame that load drew. The CSV route serves the file
 * dfo-apis' slot data route exports on that pin, so the file holds the
 * page's values from any server, whatever the slot serves by then. Each card
 * is read on its own, so a card that fails, or is slow, leaves the others'
 * tables standing. The page waits `PAGE_DEADLINE_MS` for the reads and
 * renders without the tables still missing, while those reads run on, until
 * `FILL_DEADLINE_MS` after the batch started, to fill the cache for the next
 * request.
 *
 * Server-only, without a `server-only` import so `node --test` can load it.
 */

import { unstable_cache } from 'next/cache.js';

import { asRecord } from '../asRecord.ts';
import {
    bodyBytes,
    readShare,
    readSlotFile,
    type ShareRecord,
    type SharesBackend,
    type SlotPin,
} from '../chat/apisShares.ts';
import { type CardRef, type FrameRef, type Widget } from '../chat/widgets.ts';
import {
    type CardFacts,
    type ChartTable,
    chartTableOf,
    isoDate,
    listOf,
    sourceLineOf,
    withRowBudget,
} from '../share/cardFacts.ts';
import {
    cachedCardLoad,
    type CardLoad,
    isReadFailure,
    libraryShareTag,
    loadCards,
    type SlotTarget,
    slotTargetOf,
} from '../share/cardLoad.ts';
import { formatPeriod } from '../studio/period.ts';
import { problem, type ProblemStatus } from '../proxy/problem.ts';
import {
    REQUEST_REFUSALS,
    shownDataCardIds,
    shownPageCards,
    slotPinOfQuery,
} from '../studio/slotCards.ts';
import { DFO_ORGANIZATION, SITE_NAME, SITE_ORIGIN } from '../site.ts';
import {
    clip,
    DESCRIPTION_MAX,
    DESCRIPTION_MIN,
    httpUrl,
    type Licence,
    licenceOf,
} from '../structuredData.ts';
import { artifactPath, type LibraryArtifact } from './artifact.ts';
import { libraryEmbedText } from './embedCode.ts';

const REVALIDATE_SECONDS = 300;

// The share read, then its slots four at a time through `loadCards`' gate,
// so a canvas of nine data cards takes the share read and three waves. A slot
// read can start dfo-apis' check of a live slot for newer data, its slow
// path. The page gives the reads 1.5 s and renders without the tables still
// missing after that.
const PAGE_DEADLINE_MS = 1_500;

// How long after a batch of reads starts a read that missed the page's
// deadline may run on to fill the cache.
const FILL_DEADLINE_MS = 10_000;

// dfo-apis statuses that say the share is gone. A refusal under one of them
// is permanent unless dfo-apis marks it `retryable`.
const PERMANENT_STATUSES = new Set([404, 410, 422]);

// Five minutes, as the page's link-preview image and its rows.
const OPEN_CACHE = 'public, max-age=300, must-revalidate';

type ChartArtifact = Pick<
    LibraryArtifact,
    'slug' | 'shareId' | 'title' | 'description' | 'sources' | 'cardCites'
>;

type Source = { '@type': 'Dataset'; name: string; url?: string; license?: Licence };

type Dataset = {
    '@context': 'https://schema.org';
    '@type': 'Dataset';
    name: string;
    description: string;
    url: string;
    temporalCoverage: string;
    variableMeasured: string;
    creator: typeof DFO_ORGANIZATION;
    publisher: typeof DFO_ORGANIZATION;
    isAccessibleForFree: true;
    dateModified?: string;
    includedInDataCatalog: { '@type': 'DataCatalog'; name: string; url: string };
    isBasedOn?: Source[];
    license?: Licence;
    distribution: { '@type': 'DataDownload'; encodingFormat: 'text/csv'; contentUrl: string };
};

/**
 * A card of a share's page that draws from a slot, as the share's entry
 * keeps it: its payload id, its place among the cards the page shows (from
 * 1), its read's target (`slotTargetOf`), the card the page holds until the slot
 * fills it, and the title the share saved for it. Plain JSON, so the cache
 * can hold it.
 */
export type ShareCard = {
    id: string;
    position: number;
    target: SlotTarget;
    held: Widget;
    title: string | null;
};

/** A refusal of the share (`card` null) or of one card's slot that a later
 *  read will not change. */
export type SlotRefusal = { card: string | null; status: number | undefined; code: string };

/**
 * The cards a card or canvas share's page shows that draw from a slot, in
 * page order, the share's refusal when a later read will not change it,
 * the ids of every data card the page shows, held or stored, in page order
 * (`shownDataCardIds`), whose places index the artifact's `cardCites`, whether the share is a card share (`single`), whose
 * one chart stands for the whole artifact, and, for a snapshot, whose slots
 * keep their frames, the time it was made. Plain JSON, so the cache can hold
 * it.
 */
export type ShareCards = {
    cards: ShareCard[];
    dataIds: string[];
    refused: SlotRefusal | null;
    single: boolean;
    snapshotAt: string | null;
};

/**
 * What one card of a share draws, as dfo-apis serves its slot: the card's
 * payload id, its place on the page, the slot, the card and the frame its
 * read drew (null for a live read that names none), and the card's facts
 * (`cardFactsOf`) under the title the share saved for it.
 */
export type SlotChart = CardFacts & {
    id: string;
    position: number;
    slot: number;
    card: CardRef;
    frame: FrameRef | null;
};

/** A chart as the page shows it: `dateModified` falls back to a snapshot's
 *  making when the card names no date. */
export type ShownChart = SlotChart & { dateModified: string | null };

/**
 * What the page shows of one data card. A card whose values make rows shows
 * their table (`ChartTable`), cut to `withRowBudget`'s budget, and its
 * pinned CSV link; a card with no rows shows neither, `window` null. The
 * Dataset block describes the CSV, so it stands only where the CSV holds
 * the table's periods and no others.
 */
export type LibraryChartData = Omit<ChartTable, 'window'> & {
    id: string;
    // The chart's name, which the page shows beside its table when it shows
    // more than one; null otherwise.
    label: string | null;
    // What the values measure, else the chart's name: the table's caption
    // and the Dataset's `variableMeasured`.
    measure: string;
    // The periods all rows span; null when the card has none.
    window: ChartTable['window'] | null;
    // The download link of the page and of the Dataset block, pinned to the
    // card and frame the rows are drawn on; null when the card has no rows
    // or its read named no frame.
    csvHref: string | null;
    // A sentence beside the CSV link when the file holds more than the
    // table: a key number's change basis periods (`rowsCoverFile`).
    fileNote: string | null;
    dataset: Dataset | null;
    // The card's lead sentence, null when it has none.
    lead: string | null;
    // "Source: <name> (<licence>)." or "Sources: <a> (<licence>), <b>.", with
    // a licence only where one is stated; "Source: DFO calculation." for a
    // computed card that credits none; null otherwise (`sourceLineOf`).
    sourceLine: string | null;
    // The sources the source line names, with "DFO calculation" for a
    // computed card that credits none, so the lines of several cards merge
    // into one (`sourceLineOf`). `key` is the source's `sourceKey`, where the
    // card or its stored citation knows it.
    credits: { name: string; key?: string; license?: Licence }[];
};

// Quarter and half-year labels become ISO 8601 month bounds in the metadata.
const monthBound = (period: string, end: boolean): string => {
    const match = /^(\d{4})-(Q[1-4]|H[12])$/.exec(period);

    if (!match) {
        return period;
    }

    const [, year, grain] = match;
    const months = grain.startsWith('Q') ? 3 : 6;
    const month = Number(grain[1]) * months - (end ? 0 : months - 1);

    return `${year}-${String(month).padStart(2, '0')}`;
};

// The title the card was renamed to in the share, which the embed shows.
const savedTitle = (payload: unknown, id: string): string | undefined => {
    const title = asRecord(asRecord(payload)?.['titles'])?.[id];

    return typeof title === 'string' && title.trim() ? title : undefined;
};

export { isReadFailure, libraryShareTag };

// The refusal of the share `error` is when a later read will not change it,
// else null.
const permanentRefusal = (error: unknown, card: string | null): SlotRefusal | null =>
    isReadFailure(error) &&
    !error.retryable &&
    (error.code === 'backend_invalid' ||
        (error.status !== undefined && PERMANENT_STATUSES.has(error.status)))
        ? { card, status: error.status, code: error.code }
        : null;

// A card's date, else, for a snapshot, whose slots keep their frames, the
// day the share was made. A live slot's own date would take a read of the
// share's history, which the page does not make.
const shownChart = (chart: SlotChart, share: ShareCards): ShownChart => ({
    ...chart,
    dateModified: chart.dataDate ?? (isoDate(share.snapshotAt) ? share.snapshotAt : null),
});

// The chart `card`'s load draws, under the title the share saved for it,
// or null for a load that draws none.
const chartOf = (card: ShareCard, load: CardLoad): SlotChart | null =>
    load.state === 'drawn'
        ? {
              ...load.facts,
              id: card.id,
              position: card.position,
              slot: card.target.slot,
              card: load.target.card,
              frame: load.frame,
              title: card.title ?? load.facts.title,
          }
        : null;

/**
 * The cards of share `shareId` its page shows that draw from a slot
 * (`shownPageCards`): a card share's one card, and every card a canvas
 * shows, each with the target its read checks (`slotTargetOf`). A snapshot
 * card whose slot recorded no frame is left out. A share dfo-apis refuses in a way a later read will not change is
 * kept in `refused`. Any other failed read throws its `SharesError`.
 */
export const readShareCards = async (
    shares: SharesBackend,
    shareId: string,
): Promise<ShareCards> => {
    let share: ShareRecord | null;

    try {
        share = await readShare(shares, shareId);
    } catch (error) {
        const refusal = permanentRefusal(error, null);

        if (refusal) {
            return { cards: [], dataIds: [], refused: refusal, single: true, snapshotAt: null };
        }

        throw error;
    }

    if (share?.kind !== 'card' && share?.kind !== 'canvas') {
        return { cards: [], dataIds: [], refused: null, single: true, snapshotAt: null };
    }

    const { payload } = share;

    return {
        cards: shownPageCards(share).flatMap((page, index) => {
            const target = page.ref && page.slot !== null && slotTargetOf(share, page.slot);

            return target
                ? [
                      {
                          id: page.id,
                          position: index + 1,
                          target,
                          held: page.held,
                          title: savedTitle(payload, page.id) ?? null,
                      },
                  ]
                : [];
        }),
        dataIds: shownDataCardIds(share),
        refused: null,
        single: share.kind === 'card',
        snapshotAt: share.mode === 'snapshot' ? share.createdAt : null,
    };
};

// A backend whose calls end `FILL_DEADLINE_MS` from now, so a read that
// fills a cache entry outlives a page that stops waiting for it.
const filling = (backend: SharesBackend): SharesBackend => ({
    ...backend,
    signal: AbortSignal.timeout(FILL_DEADLINE_MS),
});

/**
 * `readShareCards`, cached per share under `libraryShareTag` for
 * `REVALIDATE_SECONDS`, the lifetime of the link-preview image. The cache is
 * stale-while-revalidate: the first request after an entry expires is served
 * the old entry and starts a read, and later requests get that read's answer.
 * A switch to snapshot or a take-down made through the site (`PATCH` and
 * `DELETE /api/share/<id>`, and a Library withdrawal) expires every entry
 * under the share's tag at once on the instance that served the write. Other
 * instances, and a change made directly through dfo-apis, show it after
 * `REVALIDATE_SECONDS` and one more view, as any other change does, since the
 * cache is each instance's own. A read that started before the write and ends
 * after it stores what it read, which shows until that entry expires in turn.
 * A failed read throws, stores nothing and leaves the old entry in place.
 * The reads name the caller of the request that fills the entry, as the
 * card entries' do.
 */
export const cachedShareCards = (backend: SharesBackend, shareId: string): Promise<ShareCards> =>
    unstable_cache(
        (id: string) => readShareCards(filling(backend), id),
        ['library-share-cards-v3'],
        {
            revalidate: REVALIDATE_SECONDS,
            tags: [libraryShareTag(shareId)],
        },
    )(shareId);

// Card `card`'s load, cached (`cachedCardLoad`), with every call bounded by
// `signal`.
const cardLoadOf = (
    backend: SharesBackend,
    shareId: string,
    card: ShareCard,
    signal: AbortSignal,
): Promise<CardLoad> => cachedCardLoad({ ...backend, signal }, shareId, card.target, card.held);

type DescriptionParts = {
    measure: string;
    window: ChartTable['window'];
    sources: readonly Source[];
    single: boolean;
};

/**
 * For an artifact of one chart, the Library description when it is long
 * enough for a Dataset. Otherwise one built from the chart, which names the
 * measure, the places or series, the period, the sources and the artifact's
 * title. Either is clipped to `DESCRIPTION_MAX`. Each chart of a canvas gets its own built
 * description, since the Library's describes the whole canvas.
 */
const datasetDescription = (
    artifact: ChartArtifact,
    chart: SlotChart,
    { measure, window, sources, single }: DescriptionParts,
): string => {
    const own = artifact.description.trim();

    if (single && own.length >= DESCRIPTION_MIN) {
        return clip(own, DESCRIPTION_MAX);
    }

    const names = [...new Set(chart.rows.map(({ series }) => series))];
    const period =
        window.start === window.end
            ? `in ${formatPeriod(window.start)}`
            : `from ${formatPeriod(window.start)} to ${formatPeriod(window.end)}`;
    const sentences = [
        `${measure.charAt(0).toUpperCase()}${measure.slice(1)} for ${listOf(names)} ${period}.`,
        ...(sources.length ? [`Source: ${listOf(sources.map(({ name }) => name))}.`] : []),
        `Published in the Development Finance Observatory Library as "${artifact.title}".`,
    ];

    return clip(sentences.join(' '), DESCRIPTION_MAX);
};

/**
 * The CSV route's address for `chart`, pinned to the card and frame the rows
 * are drawn on: `data.csv` for an artifact of one chart, and
 * `data.csv?card=<id>` for each chart of an artifact with more, with the
 * card in `component_id` and `revision` and the frame in `spec_id` and
 * `content_version`, as dfo-apis' slot routes name them.
 */
const csvHrefOf = (
    slug: string,
    chart: SlotChart,
    pin: SlotPin,
    { single }: { single: boolean },
): string => {
    const query = new URLSearchParams({
        ...(single ? {} : { card: chart.id }),
        component_id: pin.card.component_id,
        revision: String(pin.card.revision),
        spec_id: pin.frame.spec_id,
        content_version: pin.frame.content_version,
    });

    return `${artifactPath(slug)}/data.csv?${query}`;
};

/**
 * What the page shows of a Library chart drawn from `chart`: its lead and
 * source line, and, where its values make rows, their table, and, where its
 * read named a frame, its CSV link and Dataset block (`LibraryChartData`). The chart of a card share (`single`)
 * names its Dataset by the artifact's title. Each chart of a canvas is named
 * by its own title, or by the artifact's title and its place on the page
 * when it has none. With `labelled`, the table carries that name too.
 */
export const chartDataOf = (
    chart: ShownChart,
    artifact: ChartArtifact,
    origin: string,
    { single = true, labelled = false }: { single?: boolean; labelled?: boolean } = {},
): LibraryChartData => {
    const table = chartTableOf(chart);
    const storedSources = new Map(artifact.sources.map(({ name, url }) => [name, url]));
    // The chart's own sources; else the artifact's, when the artifact is that
    // one chart and DFO did not compute it, since a computed artifact's
    // stored sources can name its inputs; else none. The line, the
    // description, `isBasedOn` and the licence all read this one list.
    const chartSources: {
        key?: string;
        name: string;
        url: string | null;
        licence: string | null;
    }[] = chart.sources.length
        ? chart.sources
        : single && !chart.computed
          ? artifact.sources.map((source) => ({ ...source, licence: null }))
          : [];
    const sources: Source[] = chartSources.map(({ name, url, licence }) => {
        const sourceUrl = url ?? storedSources.get(name);

        return {
            '@type': 'Dataset',
            name,
            url: sourceUrl?.startsWith('/data/sources/')
                ? new URL(sourceUrl, origin).href
                : httpUrl(sourceUrl),
            license: licenceOf(licence),
        };
    });
    const title =
        chart.title.trim() ||
        (single ? artifact.title : `${artifact.title}, chart ${chart.position}`);
    const name = single ? artifact.title : title;
    const measure = chart.measure?.trim() || title;
    const shown = {
        id: chart.id,
        label: labelled ? name : null,
        measure,
        lead: chart.lead,
        sourceLine: sourceLineOf(sources, { computed: chart.computed }),
        credits: sources.length
            ? sources.map(({ name, license }, index) => {
                  const { key } = chartSources[index];

                  return key ? { name, key, license } : { name, license };
              })
            : chart.computed
              ? [{ name: 'DFO calculation' }]
              : [],
    };

    if (!table) {
        return {
            ...shown,
            rows: [],
            totalRows: 0,
            shownWindow: null,
            window: null,
            seriesHeading: chart.seriesHeading,
            periodHeading: 'Year',
            csvHref: null,
            fileNote: null,
            dataset: null,
        };
    }

    if (!chart.frame) {
        return { ...shown, ...table, csvHref: null, fileNote: null, dataset: null };
    }

    const { window } = table;
    const start = monthBound(window.start, false);
    const end = monthBound(window.end, true);
    const csvHref = csvHrefOf(
        artifact.slug,
        chart,
        { card: chart.card, frame: chart.frame },
        { single },
    );
    const [source] = sources;

    return {
        ...shown,
        ...table,
        csvHref,
        fileNote: chart.rowsCoverFile
            ? null
            : 'The file also holds the values for the periods the change compares.',
        dataset: chart.rowsCoverFile
            ? {
                  '@context': 'https://schema.org',
                  '@type': 'Dataset',
                  name,
                  description: datasetDescription(artifact, chart, {
                      measure,
                      window,
                      sources,
                      single,
                  }),
                  url: new URL(artifactPath(artifact.slug), origin).href,
                  temporalCoverage: start === end ? start : `${start}/${end}`,
                  variableMeasured: measure,
                  creator: DFO_ORGANIZATION,
                  publisher: DFO_ORGANIZATION,
                  isAccessibleForFree: true,
                  dateModified: chart.dateModified ?? undefined,
                  includedInDataCatalog: {
                      '@type': 'DataCatalog',
                      name: `${SITE_NAME} Library`,
                      url: new URL('/library', origin).href,
                  },
                  isBasedOn: sources.length ? sources : undefined,
                  license: sources.length === 1 ? source.license : undefined,
                  distribution: {
                      '@type': 'DataDownload',
                      encodingFormat: 'text/csv',
                      contentUrl: new URL(csvHref, origin).href,
                  },
              }
            : null,
    };
};

// The sources the data card at place `cite` among those the page shows
// (`shownDataCardIds`) credits by its citation as the artifact kept it at
// publish (`publishedCite`). A citation in the source's own words (`text`)
// credits the sources stored beside it, each by name and by the key it was
// stored with (`sourceKeys`), so a source a drawn card also credits is
// credited once. One stored without source names, or whose card's
// view named none, credits its text as the card's one credit, with its
// closing full stop left to the source line. A citation that names no
// source credits none, as the card's own read did at publish. A card with no
// citation, in an artifact published before `cardCites`, credits none, so the
// line names the other cards' sources: the refusal is permanent, and holding
// the whole line back for it would leave the canvas with no source line.
const storedCreditsOf = (
    { cardCites }: ChartArtifact,
    place: number,
): LibraryChartData['credits'] => {
    const cite = cardCites[place];

    if (!cite) {
        return [];
    }

    const named = (sources: readonly string[]) =>
        sources.map((name, index) => {
            const key = cite.sourceKeys?.[index];

            return key ? { name, key } : { name };
        });

    if ('text' in cite) {
        if (cite.sources && cite.sources.length > 0) {
            return named(cite.sources);
        }

        const text = cite.text.trim().replace(/\.+$/, '').trim();

        return text ? [{ name: text }] : [];
    }

    return named(cite.sources);
};

/**
 * What the page shows of each data card a Library artifact shows (`chartDataOf`), from each card's
 * load (`cachedCardLoad`), in page order. Each table is cut to the rows `withRowBudget` keeps. A
 * card with no rows, no lead and no source line has nothing to show and is left out. The result is
 * empty when the share shows no data card, the share's read fails, or it is not done in
 * `deadlineMs`, and leaves out a card whose own read fails or is not done by then. A read that
 * misses the deadline goes on to fill the cache, until `fillMs` after its batch started, and
 * `waitUntil` receives it so the server keeps running it after the response. A read still queued
 * at `fillMs` makes no request. `complete` is false when the share's read or any card's failed or
 * was late, so what the page shows may leave a card out and a later read may give more. `credits`
 * are the sources every data card the page shows credits, in page order (`shownDataCardIds`): a
 * drawn card's from its read, and a stored card, which draws from no slot, or a canvas card whose
 * read is refused for good, which shows no values, by its citation as the artifact kept it at
 * publish (`storedCreditsOf`), so the embed's source line credits it.
 * A permanent refusal leaves `complete` true.
 */
export const libraryChartRead = async (
    backend: SharesBackend,
    artifact: ChartArtifact,
    origin: string,
    {
        deadlineMs = PAGE_DEADLINE_MS,
        fillMs = FILL_DEADLINE_MS,
        waitUntil,
    }: {
        deadlineMs?: number;
        fillMs?: number;
        waitUntil?: (pending: Promise<unknown>) => void;
    } = {},
): Promise<{
    charts: LibraryChartData[];
    complete: boolean;
    credits: LibraryChartData['credits'];
}> => {
    const { shareId } = artifact;
    const started = Date.now();
    const unavailable = (code: string, card?: string) => {
        console.warn('library_chart_data_unavailable', { share: shareId, card, code });

        return null;
    };
    const logged = (card: ShareCard, load: CardLoad) => {
        if (load.state === 'unavailable') {
            unavailable(load.code, card.id);
        }
    };
    const read = (card: ShareCard, signal: AbortSignal) =>
        cardLoadOf(backend, shareId, card, signal);
    const shareRead = cachedShareCards(backend, shareId);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<'late'>((resolve) => {
        timer = setTimeout(resolve, deadlineMs, 'late');
    });

    try {
        const share = await Promise.race([shareRead, late]);

        if (share === 'late') {
            // The share's read and then its cards' run on to fill the cache.
            waitUntil?.(
                shareRead
                    .then(async ({ cards }) => {
                        const loads = await loadCards(cards, read, {
                            deadlineMs: fillMs,
                        });

                        loads.forEach((load, index) => logged(cards[index] as ShareCard, load));
                    })
                    .catch((error: unknown) =>
                        unavailable(isReadFailure(error) ? error.code : 'fill_failed'),
                    ),
            );
            unavailable('page_deadline');

            return { charts: [], complete: false, credits: [] };
        }

        const loads = await loadCards(share.cards, read, {
            deadlineMs: Math.max(0, deadlineMs - (Date.now() - started)),
            fillMs,
            waitUntil,
            lateLoad: logged,
        });
        const shown = share.cards.flatMap((card, index) => {
            const load = loads[index] as CardLoad;

            logged(card, load);

            if (load.state === 'drawn' && !load.frame) {
                // Its table shows with no CSV link or Dataset, which need a frame.
                console.warn('library_slot_unframed', { share: shareId, slot: card.target.slot });
            }

            return chartOf(card, load) ?? [];
        });
        const { single } = share;
        // From the cards the share shows, so a card that failed or was late
        // leaves the others' names in place.
        const labelled = share.cards.length > 1;
        const charts = withRowBudget(
            shown
                .map((chart) =>
                    chartDataOf(shownChart(chart, share), artifact, origin, {
                        single,
                        labelled,
                    }),
                )
                .filter(({ rows, lead, sourceLine }) => rows.length || lead || sourceLine),
        );
        const drawnCredits = new Map(charts.map(({ id, credits }) => [id, credits]));
        const slotted = new Map(share.cards.map(({ id }, index) => [id, index]));

        return {
            charts,
            complete: loads.every(({ state }) => state !== 'unavailable'),
            credits: share.dataIds.flatMap((id, place) => {
                const index = slotted.get(id);

                return index === undefined || (!single && loads[index]?.state === 'refused')
                    ? storedCreditsOf(artifact, place)
                    : (drawnCredits.get(id) ?? []);
            }),
        };
    } catch (error) {
        if (!isReadFailure(error)) {
            throw error;
        }

        unavailable(error.code);

        return { charts: [], complete: false, credits: [] };
    } finally {
        clearTimeout(timer);
    }
};

/** The charts of `libraryChartRead`. */
export const libraryChartData = async (
    ...args: Parameters<typeof libraryChartRead>
): Promise<LibraryChartData[]> => (await libraryChartRead(...args)).charts;

/**
 * The answer of `GET /library/<slug>/embed-text`: `libraryEmbedText` for
 * `artifact` from `libraryChartRead`, which waits `FILL_DEADLINE_MS` for the
 * cards, since the page's Embed shows its own text meanwhile. An answer is
 * not stored, so an incomplete one is read afresh when asked again. No
 * artifact (an unknown or withdrawn one, or one the page would not show) and
 * a data artifact, which has no embed, are 404.
 */
export const libraryEmbedTextResponse = async (
    backend: SharesBackend,
    artifact: (ChartArtifact & Pick<LibraryArtifact, 'kind' | 'mode'>) | null,
    origin: string,
    { waitUntil }: { waitUntil?: (pending: Promise<unknown>) => void } = {},
): Promise<Response> => {
    if (artifact === null || artifact.kind === 'data') {
        return problem({
            status: 404,
            code: 'not_found',
            detail: 'There is no Library artifact with an embed at this address.',
            retryable: false,
            headers: { 'Cache-Control': 'no-store' },
        });
    }

    const { charts, complete, credits } = await libraryChartRead(backend, artifact, origin, {
        deadlineMs: FILL_DEADLINE_MS,
        fillMs: FILL_DEADLINE_MS,
        waitUntil,
    });

    // Only the page's Embed asks it, so search engines leave it unindexed.
    return Response.json(libraryEmbedText(artifact, charts, { complete, credits }), {
        headers: { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' },
    });
};

type Failure = { code: string; retryable?: boolean; status?: number; retryAfterS?: number };

// The statuses with which dfo-apis refuses a request itself, which the CSV
// route answers under as dfo-apis gave them: those the share download maps
// (`REQUEST_REFUSALS`), and 410, a slot or frame gone for good.
const PASSED_REFUSALS = [...REQUEST_REFUSALS, 410] as const satisfies readonly ProblemStatus[];

/**
 * The CSV route's answer to a failed read: a refusal dfo-apis made of the
 * request itself (`PASSED_REFUSALS`), `frame_not_served` (404) and
 * `frame_expired` (410) among them, under its own status, a 429 with its
 * `Retry-After`, and 502 for any other fault.
 */
export const readFailureResponse = ({
    code,
    status,
    retryable,
    retryAfterS,
}: Failure): Response => {
    const answer =
        status === 429 ? 429 : (PASSED_REFUSALS.find((refusal) => refusal === status) ?? 502);

    return problem({
        status: answer,
        code,
        detail: 'The card has no data file to serve.',
        retryable: retryable === true,
        headers: {
            'Cache-Control': 'no-store',
            ...(answer === 429 && retryAfterS !== undefined
                ? { 'Retry-After': String(retryAfterS) }
                : {}),
        },
    });
};

// The CSV route's answer to a refusal the cache holds: its own status when
// it is one of `PASSED_REFUSALS`, and 404 `not_found` for any other,
// `backend_invalid` (an answer outside dfo-apis' shape, with no status)
// included, since the card has no data to serve.
const storedRefusalResponse = ({ status, code }: SlotRefusal): Response => {
    const answer = PASSED_REFUSALS.find((refusal) => refusal === status);

    return answer === undefined
        ? noData()
        : problem({
              status: answer,
              code,
              detail: 'The card has no data file to serve.',
              retryable: false,
              headers: { 'Cache-Control': 'no-store' },
          });
};

const noData = (): Response =>
    problem({
        status: 404,
        code: 'not_found',
        detail: 'This Library artifact has no data rows.',
        retryable: false,
        headers: { 'Cache-Control': 'no-store' },
    });

// A card load's answer as the CSV route gives it, or null for one that
// draws rows, whose file the route serves.
const loadResponse = (load: CardLoad): Response | null => {
    switch (load.state) {
        case 'refused':
            return storedRefusalResponse({ card: null, ...load });
        case 'unavailable':
            return readFailureResponse(load);
        case 'absent':
            return noData();
        case 'drawn':
            return load.facts.rows.length ? null : noData();
    }
};

// The card a request names, with its load when finding it took one: card
// `card`, a card share's one card, or a canvas's first card whose load
// draws rows. A canvas card whose read fails or is refused is passed over.
// A canvas with no card that draws rows answers the first refusal or
// failure its loads met, and with none, no card.
const requestedCard = async (
    backend: SharesBackend,
    shareId: string,
    share: ShareCards,
    card: string | null,
): Promise<{ shown: ShareCard; load?: CardLoad } | { failed: CardLoad } | null> => {
    if (card !== null || share.single) {
        const found = card === null ? share.cards[0] : share.cards.find(({ id }) => id === card);

        return found ? { shown: found } : null;
    }

    let first: { failed: CardLoad } | null = null;

    for (const shown of share.cards) {
        const load = await cachedCardLoad(backend, shareId, shown.target, shown.held);

        if (load.state === 'drawn' && load.facts.rows.length) {
            return { shown, load };
        }

        if (load.state === 'refused' || load.state === 'unavailable') {
            first ??= { failed: load };
        }
    }

    return first;
};

/** A CSV request's card and pin, from the route's query: `card`, and
 *  `component_id`, `revision`, `spec_id` and `content_version`, all four or
 *  none. Null for any other set, or a revision that is not a whole number
 *  from 1. */
export const libraryCsvQuery = (
    query: URLSearchParams,
): { card: string | null; pin: SlotPin | null } | null => {
    const named = slotPinOfQuery(query);

    return named ? { card: query.get('card'), pin: named.pin } : null;
};

/**
 * `GET /library/<slug>/data.csv?card=&component_id=&revision=&spec_id=&content_version=`, for
 * a published artifact: the data file of chart `card` (the first chart when `card` is null)
 * pinned to `pin`, the card and frame the page's link names, or on the frame the slot serves
 * when `pin` is null. The file is dfo-apis' unbundled CSV export of the card's slot, with every
 * column the card's rows carry, so a link the page pinned serves the page's values from any
 * server however far the slot has moved on. A pinned request first loads the card on its pin
 * (`cachedCardLoad`, with a read that names the pin), so dfo-apis decides whether the slot
 * served that card on that frame. A card that draws no rows on the pin, or in its current load,
 * is 404. dfo-apis' refusals and failed reads answer as `readFailureResponse` maps them: a pin
 * the slot never served 404 `frame_not_served`, a frame DFO no longer holds 410
 * `frame_expired`, a 429 with its `Retry-After`. A card or share the cache holds as refused
 * answers as `storedRefusalResponse` maps it. Any other card, and an artifact with no chart, is
 * 404. The file's `Link` header names the artifact's page as the address to cite. An open
 * Library's file is cached publicly for five minutes. An admin's preview is not stored.
 */
export const libraryCsvResponse = async (
    backend: SharesBackend,
    artifact: Pick<LibraryArtifact, 'slug' | 'shareId'>,
    { card, pin, open }: { card: string | null; pin: SlotPin | null; open: boolean },
): Promise<Response> => {
    const { shareId } = artifact;
    const reads = filling(backend);

    try {
        const share = await cachedShareCards(backend, shareId);

        if (share.refused) {
            return storedRefusalResponse(share.refused);
        }

        const requested = await requestedCard(reads, shareId, share, card);

        if (requested === null) {
            return noData();
        }

        if ('failed' in requested) {
            return loadResponse(requested.failed) ?? noData();
        }

        const { shown } = requested;

        // A snapshot's slots keep their cards, so a pin of another card is
        // one no read could serve, answered here. A live slot's card can be
        // newer than the cached record, so dfo-apis judges that pin.
        if (
            pin &&
            share.snapshotAt !== null &&
            (pin.card.component_id !== shown.target.card.component_id ||
                pin.card.revision !== shown.target.card.revision)
        ) {
            return readFailureResponse({ code: 'frame_not_served', status: 404 });
        }

        const load = pin
            ? await cachedCardLoad(
                  reads,
                  shareId,
                  { slot: shown.target.slot, card: pin.card, frame: pin.frame },
                  shown.held,
                  { named: true },
              )
            : (requested.load ?? (await cachedCardLoad(reads, shareId, shown.target, shown.held)));
        const refusal = loadResponse(load);

        if (refusal) {
            return refusal;
        }

        // A request without a pin reads the file on the frame the slot
        // serves, whatever frame a stale entry holds. The body is read whole
        // first, so a file cut off at the call's deadline answers an error,
        // not a short file.
        const file = await bodyBytes(
            await readSlotFile(backend, shareId, shown.target.slot, {
                format: 'csv',
                bundle: 'false',
                pin,
            }),
        );
        const name = share.single ? artifact.slug : `${artifact.slug}-${shown.position}`;

        return new Response(file, {
            headers: {
                'Content-Type': 'text/csv; charset=utf-8',
                'Content-Disposition': `attachment; filename="${name}.csv"`,
                'Cache-Control': open ? OPEN_CACHE : 'no-store',
                Link: `<${new URL(artifactPath(artifact.slug), SITE_ORIGIN).href}>; rel="cite-as"`,
            },
        });
    } catch (error) {
        if (!isReadFailure(error)) {
            throw error;
        }

        return readFailureResponse(error);
    }
};
