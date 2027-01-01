/**
 * The values each data card of a Library artifact draws, for the artifact page's HTML and its CSV
 * route (`/library/<slug>/data.csv`).
 *
 * The share's cards (`cachedShareCards`) and each card's load (`cachedCardLoad`) are cached under
 * the share's tag, which a take-down or a switch to snapshot made through the site expires. A
 * snapshot's card is keyed by the frame its record pins and a live card by `live`, so a snapshot
 * never reads a live entry. dfo-apis confirms each entry by its ETag before it draws, so a
 * withdrawn card is not drawn. While dfo-apis gives no verdict, the entry draws for an hour from
 * its read.
 *
 * Each download is pinned to the card and frame the page drew, so the file has the page's values
 * from any server, whatever the slot serves by then.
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
import { planEnded } from '../share/embedPlan.ts';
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

// A slot read can start dfo-apis' slow check for newer data, so the page does not wait for all.
const PAGE_DEADLINE_MS = 1_500;

const OPEN_CACHE = `public, max-age=${REVALIDATE_SECONDS}, must-revalidate`;

type ChartArtifact = Pick<
    LibraryArtifact,
    'slug' | 'shareId' | 'title' | 'description' | 'sources'
>;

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

/** `frame` is null for a live read that names none. */
export type SlotChart = CardFacts & {
    id: string;
    position: number;
    slot: number;
    card: CardRef;
    frame: FrameRef | null;
    held: Widget;
};

/** `dateModified` falls back to a snapshot's making when the card names no date. */
export type ShownChart = SlotChart & { dateModified: string | null; live: boolean };

/**
 * The Dataset block describes the CSV, so it needs the table and the CSV to have the same periods.
 */
export type LibraryChartData = CardDisclosure & {
    label: string | null;
    download: CardDownload | null;
    dataset: Dataset | null;
};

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

// A live slot's date would take a read of the share's history, which the page skips.
const shownChart = (chart: SlotChart, share: ShareCards): ShownChart => ({
    ...chart,
    dateModified: chart.dataDate ?? (isoDate(share.snapshotAt) ? share.snapshotAt : null),
    // A share that shows cards names `snapshotAt` exactly when it is a snapshot.
    live: share.snapshotAt === null,
});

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

const isWithdrawnLoad = (load: CardLoad): boolean =>
    load.state === 'refused' && load.code === VERSION_WITHDRAWN;

const isWithdrawnShare = ({ refused }: ShareCards): boolean => refused?.code === VERSION_WITHDRAWN;

// A canvas can have notes alone, so its kind does not tell.
const publishedData = ({ kind, cardCites, cardDates }: PageArtifact): boolean =>
    cardCites.length > 0 || cardDates.length > 0 || (kind !== 'canvas' && kind !== 'data');

// `confirm` bounds the confirmation of a cached card, and `signal` every call.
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

/** Built from the chart when the Library's description is too short or covers a whole canvas. */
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

const csvFileBase = (slug: string, position: number, { single }: { single: boolean }): string =>
    single ? slug : `${slug}-${position}`;

// The artifact's sources stand in only for a one-chart artifact that DFO did not compute, since a
// computed artifact's can name its inputs.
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

// Null where the CSV has more than the table's periods or the card has no CSV.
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

/** A chart with nothing to show is left out. */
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

/** `ended` says that nothing updates the cards any more. */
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
 * What the page shows of each data card, and from the same loads the text after the share's embed
 * frame, cited as `cited` says. A card whose read fails or is not done in `deadlineMs` is left out,
 * and leaves the text not `complete`. Late reads go on to fill the cache until `fillMs` after their
 * batch started, and `waitUntil` keeps the server running them after the response. `seenRevision`
 * is a revision of the share's record a caller has seen, and the share entry read is no older.
 *
 * `withdrawn` is true when dfo-apis refused the share, or every data card it shows, as withdrawn. A
 * stored card dfo-apis withdrew reads as a note, so an artifact published with data on a share with
 * no data card left has lost it all. No answer is not a withdrawal.
 *
 * Two answers stand only in the share's record, so a view that got it from the cache reads it once
 * more within `deadlineMs`: whether a card with no slot is withdrawn, and the saved title of a card
 * whose slot left the frame it was shared on, which dfo-apis leaves out once that frame is
 * withdrawn.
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
        // From the share's cards, so a card that failed leaves the others' names in place.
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
        const loadsById = new Map(
            share.cards.map((card, index) => [card.id, loads[index] as CardLoad]),
        );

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
            ended: embed !== null && planEnded(embed, loadsById),
            embedText: cited && embed && embedTextFor(embed, loadsById, cited),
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

const noData = (): Response =>
    problem({
        status: 404,
        code: 'not_found',
        detail: 'This Library artifact has no data rows.',
        retryable: false,
        headers: { 'Cache-Control': 'no-store' },
    });

const storedRefusalResponse = (refusal: { status: number | undefined; code: string }): Response =>
    readFailureResponse(refusalFailure(refusal));

const loadResponse = (load: CardLoad): Response | null => {
    const failure = pinLoadFailure(load);

    return failure && readFailureResponse(failure);
};

// Without `card`, a canvas answers its first card that draws rows, else the first refusal met.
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

const PIN_NAMES = ['component_id', 'revision', 'spec_id', 'content_version'];

/**
 * `GET /library/<slug>/data.csv?card=&component_id=&revision=&spec_id=&content_version=`. The
 * share's data route serves the file, and only when the slot serves the pinned card on the pinned
 * frame, so a pinned link serves the page's values however far the slot has moved on. Without the
 * four pin values, the file is on the frame the slot serves, and a card that draws no rows is 404.
 * Some of the four without the others is 400 `request_invalid`.
 *
 * The `Link` header names `citeAs`, the share's citable address. An open Library's file is cached
 * publicly for `REVALIDATE_SECONDS`, and an admin's preview is not stored.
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

    // The data route checks the pin, and the page links a pin only for a card with rows.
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
