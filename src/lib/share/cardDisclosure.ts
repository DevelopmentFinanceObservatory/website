/**
 * What a shared card discloses beside it, in the data section under a
 * share's page (`/s/<id>`) and a Library artifact's page
 * (`/library/<slug>`): its title and measure, lead, source line and credits,
 * its table cut to the page's row budget, the periods it spans, its slot
 * address and pinned CSV link, and a note when the file holds more than the
 * table. The caller decides which cards a page discloses and hands them in
 * page order; this module decides what each shows.
 *
 * Pure, so `node --test` can load it.
 */

import { pinQuery, type SlotPin } from '../chat/apisShares.ts';
import type { CardRef, Widget } from '../chat/widgets.ts';
import { licenceOf, type Licence } from '../structuredData.ts';
import type { SharedCardAddress } from '../studio/cardDownload.ts';
import { formatWindow } from '../studio/period.ts';
import {
    type CardFacts,
    type ChartTable,
    chartTableOf,
    sourceLineOf,
    withRowBudget,
} from './cardFacts.ts';

// The note beside the CSV link of a key number whose file holds the periods
// its change compares beside its table's row (`rowsCoverFile`).
const FILE_NOTE = 'The file also holds the values for the periods the change compares.';

/** A source a card credits, with the key a Library artifact's stored
 *  citation knows it by where the card knows it. */
export type CardCredit = { name: string; key?: string; license?: Licence };

/** A card's address on its share's slot, pinned to the card and frame its
 *  read served. */
export type PinnedCardAddress = SharedCardAddress & { pin: SlotPin };

/** What a page's download split button for one card reads: the card's kind,
 *  which its download event records, its revision, and its address on the
 *  share, pinned to the card and frame the page drew. With `fileBase`,
 *  every format saves under that name, the one the page's CSV route gives
 *  the card's file; without it, each file keeps the name the share's data
 *  route gives it. */
export type CardDownload = {
    kind: Widget['kind'];
    ref: CardRef;
    shared: SharedCardAddress;
    fileBase?: string;
};

/**
 * One card a page discloses: its payload id, its facts (`cardFactsOf`), the
 * title the share saved for it, the title it falls back to when neither the
 * saved title nor its own names it, and the sources its line credits, its
 * facts' own unless given. A card drawn from a slot on a frame its read
 * named has `slot`: its address and the path and query of the CSV route
 * that serves its file, before the pin. A stored card and a card whose read
 * named no frame have none.
 */
export type DisclosedCard = {
    id: string;
    facts: CardFacts;
    savedTitle?: string | null;
    fallbackTitle: string;
    sources?: readonly CardCredit[];
    slot: {
        address: PinnedCardAddress;
        csv: { path: string; query: Record<string, string> };
    } | null;
};

/**
 * What a page shows of one card. A card whose values make rows shows their
 * table, cut to `withRowBudget`'s budget; a card with none shows its lead and
 * source line alone, `window` null.
 */
export type CardDisclosure = Omit<ChartTable, 'window'> & {
    id: string;
    // The place of the card among those `cardDisclosureOf` was handed, which
    // a caller matches its own per-card data by.
    index: number;
    // The saved title, else the card's own, else its fallback.
    title: string;
    // What the table's values measure, else the title.
    measure: string;
    // The periods all rows span; null when the card has none.
    window: ChartTable['window'] | null;
    lead: string | null;
    // "Source: <name> (<licence>)." or "Sources: <a> (<licence>), <b>.", with
    // a licence only where one is stated; "Source: DFO calculation." for a
    // computed card that credits none; null otherwise (`sourceLineOf`).
    sourceLine: string | null;
    // The sources the source line names, with "DFO calculation" for a
    // computed card that credits none, so the lines of several cards merge
    // into one.
    credits: CardCredit[];
    // The card's slot address and CSV link, pinned to the card and frame the
    // table is drawn on; null for a card with no slot, no frame or no rows.
    address: PinnedCardAddress | null;
    csvHref: string | null;
    // A sentence beside the CSV link when the file holds more than the
    // table, as `FILE_NOTE` says; null otherwise.
    fileNote: string | null;
};

/** The CSV route at `path` with `query`, pinned to `pin`'s card and
 *  frame. */
export const pinnedCsvHref = (path: string, query: Record<string, string>, pin: SlotPin): string =>
    `${path}?${new URLSearchParams({ ...query, ...pinQuery(pin) })}`;

// A year, or a span of years written "2015 to 2024", "2015–2024" or
// "2015-2024", standing on its own: a year beside another digit, a slash or
// a dash ("2015-16", "2018/2022") is no match.
const YEAR_SPAN = /(?<![\d/–-])(\d{4})(?:\s*(?:–|-|\bto\b)\s*(\d{4}))?(?![\d/–-])/g;
const YEAR = /^\d{4}$/;

/**
 * The summary line of a card's data disclosure: `heading`, then the periods
 * the table spans in brackets, left out when the card has none or when
 * `heading` already names the same years, as a single year when the window
 * starts and ends on it or as a span from its first year to its last. The
 * check reads the heading's text, since a title is free text the share or
 * the card wrote, with no period field behind it.
 */
export const cardDataSummary = (
    heading: string,
    window: { start: string; end: string } | null,
): string => {
    if (!window) {
        return heading;
    }

    const named =
        YEAR.test(window.start) &&
        YEAR.test(window.end) &&
        [...heading.matchAll(YEAR_SPAN)].some(
            ([, start, end = start]) => start === window.start && end === window.end,
        );

    return named ? heading : `${heading} (${formatWindow(window)})`;
};

const creditsOf = (sources: readonly CardCredit[], computed: boolean): CardCredit[] =>
    sources.length
        ? sources.map(({ name, key, license }) =>
              key ? { name, key, license } : { name, license },
          )
        : computed
          ? [{ name: 'DFO calculation' }]
          : [];

// What a page shows of `card`, or null when it shows nothing: no rows, no
// lead and no source line.
const disclosureOf = ({
    id,
    facts,
    savedTitle,
    fallbackTitle,
    sources = facts.sources.map(({ key, name, licence }) => ({
        key,
        name,
        license: licenceOf(licence),
    })),
    slot,
}: DisclosedCard): Omit<CardDisclosure, 'index'> | null => {
    const table = chartTableOf(facts);
    const sourceLine = sourceLineOf(sources, { computed: facts.computed });

    if (!table && !facts.lead && !sourceLine) {
        return null;
    }

    const title = savedTitle?.trim() || facts.title.trim() || fallbackTitle;
    const shown = {
        id,
        title,
        measure: facts.measure?.trim() || title,
        lead: facts.lead,
        sourceLine,
        credits: creditsOf(sources, facts.computed),
    };

    if (!table) {
        return {
            ...shown,
            rows: [],
            totalRows: 0,
            shownWindow: null,
            window: null,
            seriesHeading: facts.seriesHeading,
            periodHeading: 'Year',
            address: null,
            csvHref: null,
            fileNote: null,
        };
    }

    const csvHref = slot ? pinnedCsvHref(slot.csv.path, slot.csv.query, slot.address.pin) : null;

    return {
        ...shown,
        ...table,
        address: slot?.address ?? null,
        csvHref,
        fileNote: csvHref && !facts.rowsCoverFile ? FILE_NOTE : null,
    };
};

/**
 * What a page shows of each of `cards`, in their order: each card with rows,
 * a lead or a source line (`disclosureOf`), its table cut to the rows
 * `withRowBudget` keeps, which the cards spend in that order. A card with
 * nothing to show is left out.
 */
export const cardDisclosureOf = (cards: readonly DisclosedCard[]): CardDisclosure[] =>
    withRowBudget(
        cards.flatMap((card, index) => {
            const disclosure = disclosureOf(card);

            return disclosure ? [{ ...disclosure, index }] : [];
        }),
    );
