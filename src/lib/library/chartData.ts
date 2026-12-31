/**
 * The values each data card (a chart, table or key number) of a Library
 * artifact draws, for the artifact page's own HTML (a lead, source line,
 * table and schema.org `Dataset` block per card, each where the card has
 * one) and its CSV route (`/library/<slug>/data.csv`).
 *
 * Two kinds of cache entry hold what dfo-apis serves, both under the share's
 * tag (`shareCacheTag`), which a take-down or a switch to snapshot made
 * through the site expires. The share's cards (`cachedShareCards`) are
 * defined in src/lib/share/cachedReads.ts. Each card's load
 * (`cachedCardLoad`) is cached per share, slot, card and frame, for
 * `REVALIDATE_SECONDS`. A snapshot's card is keyed by the frame its record
 * pins and a live card by `live`, so a snapshot never reads a live entry.
 * dfo-apis confirms each entry by its ETag before it draws, so a withdrawn
 * card is not drawn. While dfo-apis gives no verdict, the entry draws for an
 * hour from its read.
 *
 * The page draws each table from its card's load. Its data download
 * reads the share's data route (`slotDataResponse`) pinned to the card and
 * frame that load drew, and its Dataset block names the CSV route on the
 * same pin, which serves the file through that route. Both
 * routes check the pin through these entries (`cachedSlotCheck`), so a
 * snapshot card's download reads its file, and its card conditionally, once
 * the page has drawn it. Either
 * file holds the page's values from any server, whatever the slot serves by
 * then. Each card is read on its own, so a card that fails, or is slow, leaves the others'
 * tables standing. The page waits `PAGE_DEADLINE_MS` for the reads and
 * renders without the tables still missing, while those reads run on, until
 * `FILL_DEADLINE_MS` after the batch started, to fill the cache for the next
 * request.
 *
 * Server-only, without a `server-only` import so `node --test` can load it.
 */

import type { SharesBackend } from '../chat/apisShares.ts';
import { type CardRef, type FrameRef, sameFrame, type Widget } from '../chat/widgets.ts';
import {
    type CardFacts,
    cardFactsOf,
    citeRetrievedOf,
    citeTitleOf,
    type ChartTable,
    hasRows,
    holdsData,
    isoDate,
    listOf,
} from '../share/cardFacts.ts';
import {
    type CardDisclosure,
    cardDisclosureOf,
    type CardDownload,
    type DisclosedCard,
} from '../share/cardDisclosure.ts';
import {
    cachedSlotCheck,
    cachedShareCards,
    FILL_DEADLINE_MS,
    filling,
    freshShareCards,
    type ShareCard,
    type ShareCards,
} from '../share/cachedReads.ts';
import { cachedCardLoad, type CardLoad, isReadFailure, loadCards } from '../share/cardLoad.ts';
import { allEnded } from '../share/servedCard.ts';
import { VERSION_WITHDRAWN } from '../search/withdrawn.ts';
import { REVALIDATE_SECONDS } from '../share/readBudgets.ts';
import { formatPeriod } from '../studio/period.ts';
import type { EmbedFallback } from '../studio/embedSnippet.ts';
import { embedTextFor } from '../studio/embedFallback.ts';
import { widgetTitle } from '../studio/widgetTitle.ts';
import type { CitedShare } from './citableAddress.ts';
import type { DrawnCards } from './citation.ts';
import { problem } from '../proxy/problem.ts';
import {
    pinInvalidResponse,
    pinLoadFailure,
    readFailureResponse,
    refusalFailure,
    slotDataResponse,
    slotPinOfQuery,
} from '../studio/slotCards.ts';
import { DFO_ORGANIZATION, SITE_NAME } from '../site.ts';
import {
    clip,
    DESCRIPTION_MAX,
    DESCRIPTION_MIN,
    httpUrl,
    type Licence,
    licenceOf,
} from '../structuredData.ts';
import { artifactPath, type LibraryArtifact } from './artifact.ts';

// The share read, then its slots four at a time through `loadCards`' gate,
// so a canvas of nine data cards takes the share read and three waves. A slot
// read can start dfo-apis' check of a live slot for newer data, its slow
// path. The page gives the reads 1.5 s and renders without the tables still
// missing after that.
const PAGE_DEADLINE_MS = 1_500;

// As long as the page's link-preview image and its rows.
const OPEN_CACHE = `public, max-age=${REVALIDATE_SECONDS}, must-revalidate`;

type ChartArtifact = Pick<
    LibraryArtifact,
    'slug' | 'shareId' | 'title' | 'description' | 'sources'
>;

// A Library artifact as its page reads it (`libraryPageData`).
type PageArtifact = ChartArtifact & Pick<LibraryArtifact, 'kind' | 'cardCites' | 'cardDates'>;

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
 * What one card of a share draws, as dfo-apis serves its slot: the card's
 * payload id, its place on the page, the slot, the card and the frame its
 * read drew (null for a live read that names none), the card the page holds
 * for the slot (`ShareCard.held`), and the card's facts (`cardFactsOf`)
 * under the title the share saved for it.
 */
export type SlotChart = CardFacts & {
    id: string;
    position: number;
    slot: number;
    card: CardRef;
    frame: FrameRef | null;
    held: Widget;
};

/** A chart as the page shows it: `dateModified` falls back to a snapshot's
 *  making when the card names no date, and `live` is the share's mode. */
export type ShownChart = SlotChart & { dateModified: string | null; live: boolean };

/**
 * What the page shows of one data card: its disclosure (`cardDisclosureOf`)
 * with the Library's name, download and Dataset block on top. The Dataset
 * block describes the CSV, so it stands only where the CSV holds the table's
 * periods and no others.
 */
export type LibraryChartData = CardDisclosure & {
    // The chart's name, which the page shows beside its table when it shows
    // more than one; null otherwise.
    label: string | null;
    // The card's data download (`CardDataDownload`), with the name the CSV
    // route gives the card's file (`csvFileBase`); null where `csvHref` is.
    download: CardDownload | null;
    dataset: Dataset | null;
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

export { isReadFailure };

// A card's date, else, for a snapshot, whose slots keep their frames, the
// day the share was made. A live slot's own date would take a read of the
// share's history, which the page does not make.
const shownChart = (chart: SlotChart, share: ShareCards): ShownChart => ({
    ...chart,
    dateModified: chart.dataDate ?? (isoDate(share.snapshotAt) ? share.snapshotAt : null),
    // A share that shows cards names `snapshotAt` exactly when it is a snapshot.
    live: share.snapshotAt === null,
});

// The chart `card`'s load draws, under the title the share saved for it,
// or null for a load that draws none.
const chartOf = (card: ShareCard, load: CardLoad): SlotChart | null => {
    const facts = load.state === 'drawn' ? cardFactsOf(load.widget) : null;

    return load.state === 'drawn' && facts
        ? {
              ...facts,
              id: card.id,
              position: card.position,
              slot: card.target.slot,
              card: load.target.card,
              frame: load.frame,
              held: card.held,
              title: card.title ?? facts.title,
          }
        : null;
};

// Whether dfo-apis refused the card because its data was withdrawn.
const isWithdrawnLoad = (load: CardLoad): boolean =>
    load.state === 'refused' && load.code === VERSION_WITHDRAWN;

// Whether dfo-apis refused the whole share because its data was withdrawn.
const isWithdrawnShare = ({ refused }: ShareCards): boolean => refused?.code === VERSION_WITHDRAWN;

// Whether the artifact showed a data card when it was published. A canvas can
// hold notes alone, so its kind does not tell.
const publishedData = ({ kind, cardCites, cardDates }: PageArtifact): boolean =>
    cardCites.length > 0 || cardDates.length > 0 || (kind !== 'canvas' && kind !== 'data');

// Card `card`'s load, cached (`cachedCardLoad`), with every call bounded by
// `signal`, and a cached card confirmed by the time `confirm` aborts.
const cardLoadOf = (
    backend: SharesBackend,
    shareId: string,
    card: ShareCard,
    signal: AbortSignal,
    confirm: AbortSignal,
): Promise<CardLoad> =>
    cachedCardLoad({ ...backend, signal }, shareId, card.target, card.held, { confirm });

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

/** The name, without its extension, of the data file of the chart at
 *  `position` on the artifact `slug` names: the slug for an artifact of one
 *  chart (`single`), else the slug and the chart's place on the page. */
const csvFileBase = (slug: string, position: number, { single }: { single: boolean }): string =>
    single ? slug : `${slug}-${position}`;

// The sources `chart` credits: its own; else the artifact's, when the
// artifact is that one chart and DFO did not compute it, since a computed
// artifact's stored sources can name its inputs; else none. The line, the
// description, `isBasedOn` and the licence all read this one list. A
// source's page on this site is named on `origin`.
const chartSourcesOf = (
    chart: ShownChart,
    artifact: ChartArtifact,
    origin: string,
    { single }: { single: boolean },
): { source: Source; key?: string }[] => {
    const storedSources = new Map(artifact.sources.map(({ name, url }) => [name, url]));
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

    return chartSources.map(({ key, name, url, licence }) => {
        const sourceUrl = url ?? storedSources.get(name);

        return {
            key,
            source: {
                '@type': 'Dataset',
                name,
                url: sourceUrl?.startsWith('/data/sources/')
                    ? new URL(sourceUrl, origin).href
                    : httpUrl(sourceUrl),
                license: licenceOf(licence),
            },
        };
    });
};

// The Dataset block of `chart`, shown as `data` under `name`, whose CSV
// `data.csvHref` names; null where the CSV holds more than the table's
// periods (`rowsCoverFile`) or the card has no CSV.
const datasetOf = (
    data: CardDisclosure,
    chart: ShownChart,
    artifact: ChartArtifact,
    origin: string,
    { name, sources, single }: { name: string; sources: Source[]; single: boolean },
): Dataset | null => {
    const { csvHref, window, measure } = data;

    if (!csvHref || !window || !chart.rowsCoverFile) {
        return null;
    }

    const start = monthBound(window.start, false);
    const end = monthBound(window.end, true);
    const [source] = sources;

    return {
        '@context': 'https://schema.org',
        '@type': 'Dataset',
        name,
        description: datasetDescription(artifact, chart, { measure, window, sources, single }),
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
    };
};

/**
 * What the page shows of the Library charts drawn from `charts`, in their
 * order (`cardDisclosureOf`): each chart's lead and source line, and, where
 * its values make rows, their table, cut to the page's row budget, and,
 * where its read named a frame, its pinned download and Dataset block. A
 * chart with nothing to show is left out. The CSV route's address is
 * `data.csv` for an artifact of one chart (`single`), and
 * `data.csv?card=<id>` for each chart of an artifact with more, pinned to
 * the card and frame the rows are drawn on. The chart of a card share names
 * its Dataset by the artifact's title. Each chart of a canvas is named by
 * its own title, or by the artifact's title and its place on the page when
 * it has none. With `labelled`, the table carries that name too.
 */
export const libraryChartsOf = (
    charts: readonly ShownChart[],
    artifact: ChartArtifact,
    origin: string,
    { single = true, labelled = false }: { single?: boolean; labelled?: boolean } = {},
): LibraryChartData[] => {
    const sourcesOf = charts.map((chart) => chartSourcesOf(chart, artifact, origin, { single }));
    const disclosures = cardDisclosureOf(
        charts.map((chart, index): DisclosedCard => ({
            id: chart.id,
            facts: chart,
            fallbackTitle: single ? artifact.title : `${artifact.title}, chart ${chart.position}`,
            sources: sourcesOf[index].map(({ key, source: { name, license } }) => ({
                name,
                key,
                license,
            })),
            slot: chart.frame
                ? {
                      address: {
                          shareId: artifact.shareId,
                          cardId: chart.id,
                          slot: chart.slot,
                          live: chart.live,
                          pin: { card: chart.card, frame: chart.frame },
                      },
                      csv: {
                          path: `${artifactPath(artifact.slug)}/data.csv`,
                          query: single ? {} : { card: chart.id },
                      },
                  }
                : null,
        })),
    );

    return disclosures.flatMap((data) => {
        const chart = charts[data.index];
        const sources = sourcesOf[data.index].map(({ source }) => source);
        const name = single ? artifact.title : data.title;

        return [
            {
                ...data,
                label: labelled ? name : null,
                // A held card is never a text card, which no slot draws.
                download:
                    data.address && chart.held.kind !== 'text'
                        ? {
                              kind: chart.held.kind,
                              ref: chart.card,
                              shared: data.address,
                              fileBase: csvFileBase(artifact.slug, chart.position, { single }),
                          }
                        : null,
                dataset: datasetOf(data, chart, artifact, origin, { name, sources, single }),
            },
        ];
    });
};

/** What the Library page reads of its artifact (`libraryPageData`): whether
 *  dfo-apis withdrew all the data it shows, what it shows of each data card,
 *  what dfo-apis answered for each, whether nothing updates them any more
 *  (`ended`), and the text after the share's embed
 *  frame, null when the share's read failed or ran late. */
export type LibraryPageData = {
    withdrawn: boolean;
    charts: LibraryChartData[];
    drawn: DrawnCards;
    ended?: boolean;
    embedText: EmbedFallback | null;
};

const NOTHING_READ: LibraryPageData = {
    withdrawn: false,
    charts: [],
    drawn: { dataIds: [], charts: [], withdrawn: [] },
    embedText: null,
};

type PageReadOptions = {
    deadlineMs?: number;
    fillMs?: number;
    waitUntil?: (pending: Promise<unknown>) => void;
    seenRevision?: number;
};

/**
 * What the page shows of each data card a Library artifact shows (`libraryChartsOf`), from each card's
 * load (`cachedCardLoad`), in page order, and from the same loads the text after the share's embed
 * frame, cited as `cited` says (`embedTextFor`, which the share's embed text route answers too). Each
 * table is cut to the rows `withRowBudget` keeps. A card with no rows, no lead and no source line has
 * nothing to show and is left out. The charts are empty when the share shows no data card, the
 * share's read fails, or it is not done in `deadlineMs`, and leave out a card whose own read fails or
 * is not done by then. A card whose read failed or ran late leaves the text short and not
 * `complete`. The text is null without `cited`, and when the share's read failed or ran late. A read
 * that misses the deadline goes on to fill the cache, until `fillMs` after its batch started, and
 * `waitUntil` receives it so the server keeps running it after the response. A read still queued at
 * `fillMs` makes no request. `seenRevision` is a revision of the share's record a caller has seen,
 * and the cards come from a share entry no older (`cachedShareCards`). `drawn` is what dfo-apis
 * answered for each card, which its citation reads (`cardCitations`), empty when the share's read
 * failed or was late.
 *
 * `withdrawn` is true when dfo-apis refused the share, or every data card it shows, as withdrawn.
 * Notes do not count. A stored card dfo-apis withdrew reads as a note, so an artifact published
 * with data (`publishedData`) on a share with no data card left has lost it all. No answer is not
 * a withdrawal.
 *
 * Two answers stand only in the share's record, so a view that got it from the cache reads it once
 * more within `deadlineMs`: whether a card with no slot is withdrawn, and the title the share saved
 * for a card whose slot left the frame it was shared on, which dfo-apis leaves out once that frame
 * is withdrawn. Without that second answer the cached record stands, and a card that moved takes
 * the title it is served with.
 */
export const libraryPageData = async (
    backend: SharesBackend,
    artifact: PageArtifact,
    origin: string,
    cited: CitedShare | null,
    {
        deadlineMs = PAGE_DEADLINE_MS,
        fillMs = FILL_DEADLINE_MS,
        waitUntil,
        seenRevision,
    }: PageReadOptions = {},
): Promise<LibraryPageData> => {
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
    const read = (card: ShareCard, signal: AbortSignal, confirm: AbortSignal) =>
        cardLoadOf(backend, shareId, card, signal, confirm);
    const shareRead = cachedShareCards(backend, shareId, { seenRevision });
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

            return NOTHING_READ;
        }

        // The share's record as dfo-apis holds it now, or null with no answer in time.
        const readAgain = async (): Promise<ShareCards | null> => {
            const again = freshShareCards(backend, shareId).catch((error: unknown) => {
                if (!isReadFailure(error)) {
                    throw error;
                }

                return unavailable(error.code);
            });
            const answer = await Promise.race([again, late]);

            return answer !== 'late' && (answer?.embed || (answer && isWithdrawnShare(answer)))
                ? answer
                : null;
        };
        const cached = share.readAt < started;
        const slotless = share.dataIds.some((id) => !share.cards.some((card) => card.id === id));
        const [loads, beside] = await Promise.all([
            loadCards(share.cards, read, {
                deadlineMs: Math.max(0, deadlineMs - (Date.now() - started)),
                fillMs,
                waitUntil,
                lateLoad: logged,
            }),
            cached && slotless ? readAgain() : null,
        ]);
        const moved = new Set(
            share.cards.flatMap(({ id, title, sharedOn }, index) => {
                const load = loads[index] as CardLoad;

                return title !== null &&
                    !share.snapshot &&
                    load.state === 'drawn' &&
                    !sameFrame(load.frame, sharedOn)
                    ? [id]
                    : [];
            }),
        );
        const fresh = beside ?? (cached && !slotless && moved.size > 0 ? await readAgain() : null);
        const record = fresh ?? share;
        const titles = new Map(
            record.cards.flatMap(({ id, title }) =>
                cached && !fresh && moved.has(id) ? [] : [[id, title]],
            ),
        );
        const shown = share.cards.flatMap((card, index) => {
            const load = loads[index] as CardLoad;

            logged(card, load);

            if (load.state === 'drawn' && !load.frame) {
                // Its table shows with no CSV link or Dataset, which need a frame.
                console.warn('library_slot_unframed', { share: shareId, slot: card.target.slot });
            }

            return chartOf({ ...card, title: titles.get(card.id) ?? null }, load) ?? [];
        });
        const { single } = share;
        // From the cards the share shows, so a card that failed or was late
        // leaves the others' names in place.
        const labelled = share.cards.length > 1;

        const charts = libraryChartsOf(
            shown.map((chart) => shownChart(chart, share)),
            artifact,
            origin,
            { single, labelled },
        );

        const withdrawn = share.cards.flatMap(({ id }, index) =>
            isWithdrawnLoad(loads[index] as CardLoad) ? [id] : [],
        );
        const { dataIds, embed } = record;

        return {
            withdrawn:
                isWithdrawnShare(record) ||
                (embed !== null &&
                    (dataIds.length > 0
                        ? dataIds.every((id) => withdrawn.includes(id))
                        : publishedData(artifact))),
            charts,
            drawn: {
                dataIds,
                charts: share.cards.flatMap(({ id }, index) => {
                    const load = loads[index] as CardLoad;

                    return load.state === 'drawn'
                        ? [
                              {
                                  id,
                                  title:
                                      charts.find((chart) => chart.id === id)?.title ??
                                      titles.get(id) ??
                                      widgetTitle(load.widget),
                                  citeTitle: citeTitleOf(load.widget),
                                  citeRetrieved: citeRetrievedOf(load.widget),
                              },
                          ]
                        : [];
                }),
                withdrawn,
            },
            ended: allEnded(loads as CardLoad[]),
            embedText:
                cited &&
                embed &&
                embedTextFor(
                    embed,
                    new Map(share.cards.map((card, index) => [card.id, loads[index] as CardLoad])),
                    cited,
                ),
        };
    } catch (error) {
        if (!isReadFailure(error)) {
            throw error;
        }

        unavailable(error.code);

        return NOTHING_READ;
    } finally {
        clearTimeout(timer);
    }
};

// 404 for a CSV request naming no card that draws rows.
const noData = (): Response =>
    problem({
        status: 404,
        code: 'not_found',
        detail: 'This Library artifact has no data rows.',
        retryable: false,
        headers: { 'Cache-Control': 'no-store' },
    });

// The CSV route's answer to a refusal the cache holds (`refusalFailure`).
const storedRefusalResponse = (refusal: { status: number | undefined; code: string }): Response =>
    readFailureResponse(refusalFailure(refusal));

// A card load's answer as the CSV route gives it (`pinLoadFailure`), or null
// for one that draws rows, whose file the route serves.
const loadResponse = (load: CardLoad): Response | null => {
    const failure = pinLoadFailure(load);

    return failure && readFailureResponse(failure);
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

        if (load.state === 'drawn' && holdsData(load.widget) && hasRows(load.widget.data)) {
            return { shown, load };
        }

        if (load.state === 'refused' || load.state === 'unavailable') {
            first ??= { failed: load };
        }
    }

    return first;
};

// The query names of a pinned file, as the share's data route takes them.
const PIN_NAMES = ['component_id', 'revision', 'spec_id', 'content_version'];

/**
 * `GET /library/<slug>/data.csv?card=&component_id=&revision=&spec_id=&content_version=`, for
 * a published artifact: the data file of chart `card`, served as the share's data route serves
 * it (`slotDataResponse`, with `format=csv` and `bundle=false`) for the card's slot. Without
 * `card`, a card share serves its one chart and a canvas its first chart whose load
 * (`cachedCardLoad`) draws rows (`requestedCard`). The four pin values, which the page's link
 * names, go to that route as given, and it serves the file only when the slot serves that card
 * on that frame (`cachedSlotCheck`), so a link the page pinned serves the page's values from any
 * server however far the slot has moved on. A snapshot pin of another card than the card's slot
 * holds is 404 `frame_not_served` with no read, and a reply of another card or frame is 502
 * `card_mismatch`. The check reads through the card's cached load on the pin, so a repeat
 * download of a card and frame reads only the file. A request without them first loads its card from the cache
 * and is 404 when the card draws no rows, then serves the file on the frame the slot serves.
 * Some of the four without the others is 400 `request_invalid`, answered before any read. A
 * refusal the cache holds, the
 * share's or a card load's, answers as `storedRefusalResponse` maps it, and every other refusal
 * and failed read as `readFailureResponse` maps it. A card the share does not show is 404. A
 * served file is named after the artifact, and its `Link` header names `citeAs` as the address
 * to cite: the share's one citable address (`citableAddress` in ./citableAddress.ts). An open
 * Library's file is cached publicly for `REVALIDATE_SECONDS`. An admin's preview is not stored.
 */
export const libraryCsvResponse = async (
    backend: SharesBackend,
    artifact: Pick<LibraryArtifact, 'slug' | 'shareId'>,
    query: URLSearchParams,
    { open, citeAs }: { open: boolean; citeAs: string },
): Promise<Response> => {
    const { shareId } = artifact;
    const pinned = slotPinOfQuery(query);

    if (!pinned) {
        return pinInvalidResponse();
    }

    const reads = filling(backend);
    let share: ShareCards;

    try {
        share = await cachedShareCards(backend, shareId);
    } catch (error) {
        if (!isReadFailure(error)) {
            throw error;
        }

        return readFailureResponse(error);
    }

    if (share.refused) {
        return storedRefusalResponse(share.refused);
    }

    const requested = await requestedCard(reads, shareId, share, query.get('card'));

    if (requested === null) {
        return noData();
    }

    if ('failed' in requested) {
        return loadResponse(requested.failed) ?? noData();
    }

    const { shown } = requested;

    // A pinned request is held to its pin by the data route's check
    // (`cachedSlotCheck`). The page links a pin only for a card with rows.
    if (pinned.pin === null) {
        const refusal = loadResponse(
            requested.load ?? (await cachedCardLoad(reads, shareId, shown.target, shown.held)),
        );

        if (refusal) {
            return refusal;
        }
    }

    const fileQuery = new URLSearchParams({
        slot: String(shown.target.slot),
        format: 'csv',
        bundle: 'false',
    });

    for (const name of PIN_NAMES) {
        const value = query.get(name);

        if (value !== null) {
            fileQuery.set(name, value);
        }
    }

    const file = await slotDataResponse(
        { shares: backend },
        shareId,
        fileQuery,
        cachedSlotCheck(shareId),
        { whole: true },
    );

    if (!file.ok) {
        return file;
    }

    const name = csvFileBase(artifact.slug, shown.position, share);

    return new Response(file.body, {
        headers: {
            'Content-Type': 'text/csv; charset=utf-8',
            'Content-Disposition': `attachment; filename="${name}.csv"`,
            'Cache-Control': open ? OPEN_CACHE : 'no-store',
            Link: `<${citeAs}>; rel="cite-as"`,
        },
    });
};
