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

// Every four-digit run in a heading, a decade's ("2010s") and a fiscal
// year's ("2024-25") included.
const YEARS = /(?<!\d)\d{4}(?!\d)/g;
const YEAR = /^\d{4}$/;

// A year beside a price base ("constant 2024 prices", "2024 US$", "base
// 2015") names the prices, not the period.
const PRICE_BASE_WORD = String.raw`(?:\b(?:constant|prices|usd|dollars|base)\b|\bus\$)`;
const PRICE_BASE = new RegExp(
    String.raw`${PRICE_BASE_WORD}\W{0,3}\d{4}(?!\d)|(?<!\d)\d{4}\W{0,3}${PRICE_BASE_WORD}`,
    'i',
);

// What may come right before a period that ends the heading: a comma, or
// "in" or "for" ("Aid, 2015", "Aid in 2015", "Aid for 2015 to 2024").
const LEAD = String.raw`(?:,\s*|\s+(?:in|for)\s+)`;
// What may join a span's two years: "to", "through" or a dash.
const JOIN = String.raw`(?:\s+(?:to|through)\s+|\s*[-–—]\s*)`;
// A word after a leading year that makes the year a boundary or one end of
// a range ("2015 onwards", "2015 and after", "2015 to date").
const RANGE_WORD = String.raw`(?:onwards?|and|or|to|through|thru|until|till|up|on|before|after)\b`;

// The pattern of a heading that states exactly `start` to `end`, or `start`
// alone when they are the same year, as its observation period, in one of a
// few fixed forms. A single year ends the heading after a lead
// ("Aid, 2015", "Aid in 2015", "Aid for 2015"), stands in brackets at its
// end ("Aid (2015)"), or opens it before a word that bounds no range
// ("2015 grants"). A span ends the heading after a lead or in brackets
// ("Aid, 2015 to 2024", "Aid (2015–2024)"), or as "from 2015 to 2024" or
// "between 2015 and 2024". Both years are four digits.
const namedPeriod = (start: string, end: string): RegExp =>
    new RegExp(
        start === end
            ? String.raw`(?:(?:^|${LEAD})${start}|\(${start}\))\s*$|^${start}\s+(?!${RANGE_WORD})[a-z]`
            : String.raw`(?:(?:^|${LEAD})${start}${JOIN}${end}|\(${start}${JOIN}${end}\)|\bfrom\s+${start}\s+to\s+${end}|\bbetween\s+${start}\s+and\s+${end})\s*$`,
        'i',
    );

/**
 * The summary line of a card's data disclosure: `heading`, then the periods
 * the table spans in brackets. The brackets are left out when the card has
 * none, or when the years in `heading`, all of them, are the window's
 * and the heading states them as its period in a form `namedPeriod`
 * accepts. Any other year or form keeps them ("since 2015", "2015 onwards",
 * "FY 2015", a decade, a price base), since a repeat costs the reader
 * little and a dropped period costs the only one. The check reads the heading's
 * text, since a title is free text the share or the card wrote, with no
 * period field behind it.
 */
export const cardDataSummary = (
    heading: string,
    window: { start: string; end: string } | null,
): string => {
    if (!window) {
        return heading;
    }

    const { start, end } = window;
    const years = heading.match(YEARS) ?? [];
    const named =
        YEAR.test(start) &&
        YEAR.test(end) &&
        years.join(' ') === (start === end ? start : `${start} ${end}`) &&
        !PRICE_BASE.test(heading) &&
        namedPeriod(start, end).test(heading);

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
