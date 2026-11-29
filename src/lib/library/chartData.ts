/**
 * The values each data card (a chart, table or key number) of a Library
 * artifact draws, for the artifact page's own HTML (a lead, source line,
 * table and schema.org `Dataset` block per card, each where the card has
 * one) and its CSV route (`/library/<slug>/data.csv`).
 *
 * Two kinds of cache entry hold what dfo-apis serves, both under the share's
 * tag (`shareCacheTag`), which a take-down or a switch to snapshot made
 * through the site expires:
 *
 * - the share's cards (`cachedShareCards`), per share, for
 *   `REVALIDATE_SECONDS`;
 * - each card's load (`cachedCardLoad`), per share, slot, card and frame,
 *   for `REVALIDATE_SECONDS`. A snapshot's card is keyed by the frame its record
 *   pins and a live card by `live`, so a snapshot never reads a live entry.
 *
 * The page draws each table from its card's load. Its data download
 * reads the share's data route (`slotDataResponse`) pinned to the card and
 * frame that load drew, and its Dataset block and embed code name the CSV
 * route on the same pin, which serves the file through that route. Both
 * routes check the pin through these entries (`cachedPinCheck`), so a
 * snapshot card's download reads only its file once the page has drawn it. Either
 * file holds the page's values from any server, whatever the slot serves by
 * then. Each card is read on its own, so a card that fails, or is slow, leaves the others'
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
    readShare,
    SHARE_ID,
    SharesError,
    type ShareRecord,
    type SharesBackend,
} from '../chat/apisShares.ts';
import { type CardRef, type FrameRef, type Widget } from '../chat/widgets.ts';
import { type CardFacts, type ChartTable, isoDate, listOf } from '../share/cardFacts.ts';
import {
    type CardCredit,
    type CardDisclosure,
    cardDisclosureOf,
    type DisclosedCard,
} from '../share/cardDisclosure.ts';
import {
    cachedCardLoad,
    type CardLoad,
    isReadFailure,
    loadCards,
    PERMANENT_STATUSES,
    type SlotTarget,
    shareCacheTag,
    slotTargetOf,
    snapshotHoldsPin,
} from '../share/cardLoad.ts';
import { REVALIDATE_SECONDS, SHARE_CARDS_MAX_AGE_MS } from '../share/readBudgets.ts';
import type { SharedCardAddress } from '../studio/cardDownload.ts';
import { formatPeriod } from '../studio/period.ts';
import { problem } from '../proxy/problem.ts';
import {
    pageCards,
    type PinCheck,
    pinInvalidResponse,
    pinLoadFailure,
    readFailureResponse,
    refusalFailure,
    shownDataCardIds,
    shownPageCards,
    slotDataResponse,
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
import { artifactPath, type LibraryArtifact, type LibraryCardCite } from './artifact.ts';
import { libraryEmbedText } from './embedCode.ts';

// The share read, then its slots four at a time through `loadCards`' gate,
// so a canvas of nine data cards takes the share read and three waves. A slot
// read can start dfo-apis' check of a live slot for newer data, its slow
// path. The page gives the reads 1.5 s and renders without the tables still
// missing after that.
const PAGE_DEADLINE_MS = 1_500;

// How long after a batch of reads starts a read that missed the page's
// deadline may run on to fill the cache.
const FILL_DEADLINE_MS = 10_000;

// As long as the page's link-preview image and its rows.
const OPEN_CACHE = `public, max-age=${REVALIDATE_SECONDS}, must-revalidate`;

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

/**
 * A card of a share's page that draws from slot `slot` (`pageCards`), as a
 * pin check reads it: the target of its slot (`slotTargetOf`, null for an
 * empty slot and a snapshot slot with no recorded frame) and the card the
 * page holds until the slot fills it. Plain JSON, so the cache can hold it.
 */
export type SlotPageCard = { slot: number; target: SlotTarget | null; held: Widget };

/** A refusal of the share (`card` null) or of one card's slot that a later
 *  read will not change. */
export type SlotRefusal = { card: string | null; status: number | undefined; code: string };

/**
 * The cards a card or canvas share's page shows that draw from a slot, in
 * page order, the share's refusal when a later read will not change it,
 * the ids of every data card the page shows, held or stored, in page order
 * (`shownDataCardIds`), which find each card's citation in the artifact's `cardCites`, whether the share is a card share (`single`), whose
 * one chart stands for the whole artifact, and, for a snapshot, whose slots
 * keep their frames, the time it was made. `pageCards` are every card the
 * share's page draws from a slot, of any kind of share, and `snapshot` says
 * whether the share is a snapshot. `readAt` is when the share was read, in
 * milliseconds since the epoch. Plain JSON, so the cache can hold it.
 */
export type ShareCards = {
    cards: ShareCard[];
    pageCards: SlotPageCard[];
    snapshot: boolean;
    dataIds: string[];
    refused: SlotRefusal | null;
    single: boolean;
    snapshotAt: string | null;
    readAt: number;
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

/** A source a card credits, as `CardCredit`. `stored` marks a credit read
 *  from the artifact's stored citation (`storedCreditsOf`), whose name the
 *  Library cut (`sourceName`). */
type LibraryCredit = CardCredit & { stored?: true };

/**
 * What the page shows of one data card: its disclosure (`cardDisclosureOf`)
 * with the Library's name, download and Dataset block on top. The Dataset
 * block describes the CSV, so it stands only where the CSV holds the table's
 * periods and no others.
 */
export type LibraryChartData = Omit<CardDisclosure, 'credits'> & {
    // The chart's name, which the page shows beside its table when it shows
    // more than one; null otherwise.
    label: string | null;
    // The card's kind and revision, and its address on the artifact's share
    // pinned to the card and frame the rows are drawn on, for the page's
    // data download (`LibraryCardDownload`), which serves those rows in
    // every format; null where `csvHref` is.
    // `fileBase` is the name, without its extension, that the CSV route
    // gives the card's file (`csvFileBase`), so every format saves under it.
    download: {
        kind: Widget['kind'];
        ref: CardRef;
        shared: SharedCardAddress;
        fileBase: string;
    } | null;
    dataset: Dataset | null;
    credits: LibraryCredit[];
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

export { isReadFailure };

// The refusal of the share `error` is when a later read will not change it:
// a status of `PERMANENT_STATUSES` that dfo-apis did not mark `retryable`.
// Else null, so a reply outside dfo-apis' shape, which names no status, is
// a failed read the cache does not keep.
const permanentRefusal = (error: unknown): SlotRefusal | null =>
    isReadFailure(error) &&
    !error.retryable &&
    error.status !== undefined &&
    PERMANENT_STATUSES.has(error.status)
        ? { card: null, status: error.status, code: error.code }
        : null;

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
const chartOf = (card: ShareCard, load: CardLoad): SlotChart | null =>
    load.state === 'drawn'
        ? {
              ...load.facts,
              id: card.id,
              position: card.position,
              slot: card.target.slot,
              card: load.target.card,
              frame: load.frame,
              held: card.held,
              title: card.title ?? load.facts.title,
          }
        : null;

/**
 * The cards of share `shareId` its page shows that draw from a slot
 * (`shownPageCards`): a card share's one card, and every card a canvas
 * shows, each with the target its read checks (`slotTargetOf`). A snapshot
 * card whose slot recorded no frame is left out. `pageCards` holds every card
 * the page draws from a slot (`pageCards`), of any kind of share. A share
 * dfo-apis refuses in a way a later read will not change is kept in
 * `refused`. Null for a share dfo-apis does not have. Any other failed read
 * throws its `SharesError`.
 */
export const readShareCards = async (
    shares: SharesBackend,
    shareId: string,
): Promise<ShareCards | null> => {
    let share: ShareRecord | null;

    try {
        share = await readShare(shares, shareId);
    } catch (error) {
        const refusal = permanentRefusal(error);

        if (refusal) {
            return { ...noCards(), refused: refusal };
        }

        throw error;
    }

    if (!share) {
        return null;
    }

    const record = share;
    const slotted = {
        pageCards: pageCards(record).flatMap(({ slot, held }) =>
            slot === null ? [] : [{ slot, target: slotTargetOf(record, slot), held }],
        ),
        snapshot: record.mode === 'snapshot',
    };

    if (record.kind !== 'card' && record.kind !== 'canvas') {
        return { ...noCards(), ...slotted };
    }

    const { payload } = record;

    return {
        cards: shownPageCards(record).flatMap((page, index) => {
            const target = page.ref && page.slot !== null && slotTargetOf(record, page.slot);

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
        ...slotted,
        dataIds: shownDataCardIds(record),
        refused: null,
        single: record.kind === 'card',
        snapshotAt: record.mode === 'snapshot' ? record.createdAt : null,
        readAt: Date.now(),
    };
};

// The cards of a share that shows none: one dfo-apis does not have, or of a
// kind the Library does not publish.
const noCards = (): ShareCards => ({
    cards: [],
    pageCards: [],
    snapshot: false,
    dataIds: [],
    refused: null,
    single: true,
    snapshotAt: null,
    readAt: Date.now(),
});

// A backend whose calls end `FILL_DEADLINE_MS` from now, so a read that
// fills a cache entry outlives a page that stops waiting for it.
const filling = (backend: SharesBackend): SharesBackend => ({
    ...backend,
    signal: AbortSignal.timeout(FILL_DEADLINE_MS),
});

// Thrown inside the cache for a share dfo-apis does not have, so the cache
// stores no entry for it.
class NoShare extends Error {
    constructor() {
        super('share not stored');
    }
}

/**
 * `readShareCards`, cached per share under `shareCacheTag` for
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
 * An id outside the share id pattern (`SHARE_ID`) reads nothing, and it and a
 * share dfo-apis does not have give a share of no cards and store nothing, so
 * requests for made-up ids add no entries. Since a refresh that fails, or
 * finds no share, leaves the old entry in place, an entry read more than
 * `SHARE_CARDS_MAX_AGE_MS` ago is checked before use: the share is read
 * again, and that read answers, so a share deleted directly through dfo-apis
 * gives no cards once its entry passes that age. A check that fails is
 * logged as `library_share_cards_stale` and the old entry answers, so an
 * outage serves what the cache holds. The reads name the caller
 * of the request that fills the entry, as the card entries' do, and run
 * under `FILL_DEADLINE_MS` (`filling`).
 */
export const cachedShareCards = async (
    backend: SharesBackend,
    shareId: string,
): Promise<ShareCards> => {
    if (!SHARE_ID.test(shareId)) {
        return noCards();
    }

    const read = async (id: string) => {
        const cards = await readShareCards(filling(backend), id);

        if (!cards) {
            throw new NoShare();
        }

        return cards;
    };

    try {
        const cached = await unstable_cache(read, ['library-share-cards-v5'], {
            revalidate: REVALIDATE_SECONDS,
            tags: [shareCacheTag(shareId)],
        })(shareId);

        if (Date.now() - cached.readAt <= SHARE_CARDS_MAX_AGE_MS) {
            return cached;
        }

        try {
            return await read(shareId);
        } catch (error) {
            if (!isReadFailure(error)) {
                throw error;
            }

            console.warn('library_share_cards_stale', { share: shareId, code: error.code });

            return cached;
        }
    } catch (error) {
        if (error instanceof NoShare) {
            return noCards();
        }

        throw error;
    }
};

/** The cards a pinned data file route serves: the share's routes every card
 *  the share's page draws from a slot (`page`, `ShareCards.pageCards`), and
 *  the Library's the cards the share shows (`shown`, `ShareCards.cards`). */
export type ServedCards = 'page' | 'shown';

const servedCardsOf = (share: ShareCards, served: ServedCards): SlotPageCard[] =>
    served === 'page'
        ? share.pageCards
        : share.cards.map(({ target, held }) => ({ slot: target.slot, target, held }));

// `pending`, or a `backend_timeout` once `signal` aborts, while `pending`
// runs on under its own deadline to fill its cache entry.
const untilAborted = <T>(pending: Promise<T>, signal: AbortSignal | undefined): Promise<T> =>
    signal
        ? new Promise<T>((resolve, reject) => {
              const abort = () => reject(new SharesError('backend_timeout'));

              pending
                  .then(resolve, reject)
                  .finally(() => signal.removeEventListener('abort', abort));

              if (signal.aborted) {
                  abort();
              } else {
                  signal.addEventListener('abort', abort, { once: true });
              }
          })
        : pending;

/**
 * The pinned data file check (`PinCheck`) of share `shareId` for a route that
 * serves the cards `served` names, through the share's cache entries. The
 * share's cards (`cachedShareCards`) give the served card that draws the
 * slot: 404 `not_found` for a slot none draws, or a share dfo-apis does not
 * have, and a refusal the entry holds as `refusalFailure` maps it. A
 * snapshot pin of another card than the slot holds, or on a slot that
 * recorded no frame (`snapshotHoldsPin`), is 404 `frame_not_served`, with no
 * read. Otherwise the card's load on the pin (`cachedCardLoad`, with a read
 * that names the pin) answers as `pinLoadFailure` maps it, 404 `not_found`
 * for a card that draws no rows among them, so a repeat download of a card
 * and frame reads no card. Both entries fill under `FILL_DEADLINE_MS`
 * (`filling`), and the check stops waiting for either once `shares`' signal
 * aborts, as a `backend_timeout`, so a stalled streamed body cannot abort a
 * fill.
 */
export const cachedPinCheck =
    (shareId: string, served: ServedCards): PinCheck =>
    async (shares, slot, pin) => {
        const share = await untilAborted(cachedShareCards(shares, shareId), shares.signal);

        if (share.refused) {
            return refusalFailure(share.refused);
        }

        const card = servedCardsOf(share, served).find((page) => page.slot === slot);

        if (!card) {
            return { code: 'not_found', status: 404 };
        }

        if (share.snapshot && !snapshotHoldsPin(card.target, pin)) {
            return { code: 'frame_not_served', status: 404 };
        }

        return pinLoadFailure(
            await untilAborted(
                cachedCardLoad(
                    filling(shares),
                    shareId,
                    { slot, card: pin.card, frame: pin.frame },
                    card.held,
                    { named: true },
                ),
                shares.signal,
            ),
        );
    };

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

// The citation the artifact stored for the data card `id`, at place `place`
// among those the page shows (`shownDataCardIds`): the one naming `id` when
// every stored citation names its card (`keyedCites`), else the one at
// `place`, as a row published before citations named their cards holds them
// in page order.
const storedCiteOf = (
    { cardCites }: ChartArtifact,
    id: string,
    place: number,
): LibraryCardCite | undefined =>
    cardCites.length && cardCites.every(({ card }) => card !== undefined)
        ? cardCites.find(({ card }) => card === id)
        : cardCites[place];

// The sources the data card `id` at place `place` among those the page shows
// credits by the credits the artifact stored for it at publish
// (`storedCiteOf`, `publishedCite`), which are those its drawn copy credits
// (`cardCreditsOf`), with "DFO calculation" for a computed card that credits
// none, as `cardDisclosureOf` gives it. A card with no citation, in an artifact
// published before `cardCites`, and a citation stored before `credits`
// credit none, so the line names the other cards' sources: holding the
// whole line back for such a card would leave the canvas with no source
// line.
const storedCreditsOf = (
    artifact: ChartArtifact,
    id: string,
    place: number,
): LibraryChartData['credits'] => {
    const cite = storedCiteOf(artifact, id, place);

    if (!cite?.credits) {
        return [];
    }

    if (cite.credits.length === 0) {
        return cite.computed ? [{ name: 'DFO calculation' }] : [];
    }

    return cite.credits.map(({ key, name, licence }) => ({
        name,
        key,
        license: licenceOf(licence),
        stored: true,
    }));
};

/**
 * What the page shows of each data card a Library artifact shows (`libraryChartsOf`), from each card's
 * load (`cachedCardLoad`), in page order. Each table is cut to the rows `withRowBudget` keeps. A
 * card with no rows, no lead and no source line has nothing to show and is left out. The result is
 * empty when the share shows no data card, the share's read fails, or it is not done in
 * `deadlineMs`, and leaves out a card whose own read fails or is not done by then. A read that
 * misses the deadline goes on to fill the cache, until `fillMs` after its batch started, and
 * `waitUntil` receives it so the server keeps running it after the response. A read still queued
 * at `fillMs` makes no request. `complete` is false when the share's read or any card's failed or
 * was late, so what the page shows may leave a card out and a later read may give more. `credits`
 * are the sources every data card the page shows credits, in page order (`shownDataCardIds`): a
 * drawn card's from its read, and on a canvas a card that yields no chart (a stored card, which
 * draws from no slot, or a card whose read was refused, absent or late) by the credits the
 * artifact stored for it at publish (`storedCreditsOf`), so the embed's source line credits every
 * card the embed draws. A card share's are its one chart's. A permanent refusal leaves `complete`
 * true.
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
        const charts = libraryChartsOf(
            shown.map((chart) => shownChart(chart, share)),
            artifact,
            origin,
            { single, labelled },
        );
        const drawnCredits = new Map(charts.map(({ id, credits }) => [id, credits]));
        // A card share's page reads its one chart's line alone, so only a
        // canvas reads stored credits.
        const credits = single
            ? charts.flatMap((chart) => chart.credits)
            : share.dataIds.flatMap(
                  (id, place) => drawnCredits.get(id) ?? storedCreditsOf(artifact, id, place),
              );

        return {
            charts,
            complete: loads.every(({ state }) => state !== 'unavailable'),
            credits,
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

        if (load.state === 'drawn' && load.facts.rows.length) {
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
 * on that frame (`cachedPinCheck`), so a link the page pinned serves the page's values from any
 * server however far the slot has moved on. A snapshot pin of another card than the card's slot
 * holds is 404 `frame_not_served` with no read, and a reply of another card or frame is 502
 * `backend_invalid`. The check reads through the card's cached load on the pin, so a repeat
 * download of a card and frame reads only the file. A request without them first loads its card from the cache
 * and is 404 when the card draws no rows, then serves the file on the frame the slot serves.
 * Some of the four without the others is 400 `request_invalid`, answered before any read. A
 * refusal the cache holds, the
 * share's or a card load's, answers as `storedRefusalResponse` maps it, and every other refusal
 * and failed read as `readFailureResponse` maps it. A card the share does not show is 404. A
 * served file is named after the artifact, and its `Link` header names the artifact's page as
 * the address to cite. An open Library's file is cached publicly for `REVALIDATE_SECONDS`. An admin's
 * preview is not stored.
 */
export const libraryCsvResponse = async (
    backend: SharesBackend,
    artifact: Pick<LibraryArtifact, 'slug' | 'shareId'>,
    query: URLSearchParams,
    { open }: { open: boolean },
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
    // (`cachedPinCheck`). The page links a pin only for a card with rows.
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
        cachedPinCheck(shareId, 'shown'),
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
            Link: `<${new URL(artifactPath(artifact.slug), SITE_ORIGIN).href}>; rel="cite-as"`,
        },
    });
};
