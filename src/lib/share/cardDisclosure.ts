/**
 * What a shared card discloses beside it, on a share's page and a Library artifact's page. The
 * caller decides which cards a page discloses and passes them in page order.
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

const FILE_NOTE = 'The file also holds the values for the periods the change compares.';

export type CardCredit = { name: string; key?: string; license?: Licence };

export type PinnedCardAddress = SharedCardAddress & { pin: SlotPin };

export type CardDownload = {
    kind: Widget['kind'];
    ref: CardRef;
    shared: SharedCardAddress;
    fileBase?: string;
};

/** `slot` is set only for a card drawn from a slot on a frame its read named. `sources` replaces
 *  those of the card's facts. */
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

/** A card with no rows shows its lead and source line alone, with `window` null. */
export type CardDisclosure = Omit<ChartTable, 'window'> & {
    id: string;
    index: number;
    title: string;
    measure: string;
    window: ChartTable['window'] | null;
    lead: string | null;
    sourceLine: string | null;
    // Includes "DFO calculation" for a computed card that credits no source, so the lines of
    // several cards merge into one.
    credits: CardCredit[];
    address: PinnedCardAddress | null;
    csvHref: string | null;
    fileNote: string | null;
};

export const pinnedCsvHref = (path: string, query: Record<string, string>, pin: SlotPin): string =>
    `${path}?${new URLSearchParams({ ...query, ...pinQuery(pin) })}`;

// Every four-digit run in a heading, including a decade's ("2010s") and a fiscal year's
// ("2024-25").
const YEARS = /(?<!\d)\d{4}(?!\d)/g;
const YEAR = /^\d{4}$/;

// A year beside a price base ("constant 2024 prices", "2024 US$", "base 2015") names the prices,
// not the period.
const PRICE_BASE_WORD = String.raw`(?:\b(?:constant|prices|usd|dollars|base)\b|\bus\$)`;
const PRICE_BASE = new RegExp(
    String.raw`${PRICE_BASE_WORD}\W{0,3}\d{4}(?!\d)|(?<!\d)\d{4}\W{0,3}${PRICE_BASE_WORD}`,
    'i',
);

// What may come right before a period that ends the heading: "Aid, 2015", "Aid in 2015", "Aid for
// 2015 to 2024".
const LEAD = String.raw`(?:,\s*|\s+(?:in|for)\s+)`;
const JOIN = String.raw`(?:\s+(?:to|through)\s+|\s*[-–—]\s*)`;
// A word after a leading year that makes the year one end of a range ("2015 onwards", "2015 to
// date").
const RANGE_WORD = String.raw`(?:onwards?|and|or|to|through|thru|until|till|up|on|before|after)\b`;

// Matches a heading that states exactly `start` to `end`, or `start` alone when they are equal, as
// its period: after a lead ("Aid, 2015", "Aid in 2015 to 2024"), in brackets at the end ("Aid
// (2015–2024)"), or as "2015 grants", "from 2015 to 2024" or "between 2015 and 2024". Both years
// are four digits.
const namedPeriod = (start: string, end: string): RegExp =>
    new RegExp(
        start === end
            ? String.raw`(?:(?:^|${LEAD})${start}|\(${start}\))\s*$|^${start}\s+(?!${RANGE_WORD})[a-z]`
            : String.raw`(?:(?:^|${LEAD})${start}${JOIN}${end}|\(${start}${JOIN}${end}\)|\bfrom\s+${start}\s+to\s+${end}|\bbetween\s+${start}\s+and\s+${end})\s*$`,
        'i',
    );

/** `heading`, then the periods the table spans in brackets, unless the heading states exactly that
 *  period in a form `namedPeriod` accepts. Any other year or form keeps the brackets, since a
 *  repeat costs the reader little and a dropped period costs the only one. */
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

/** A card with nothing to show is left out. The cards spend the page's row budget in their order. */
export const cardDisclosureOf = (cards: readonly DisclosedCard[]): CardDisclosure[] =>
    withRowBudget(
        cards.flatMap((card, index) => {
            const disclosure = disclosureOf(card);

            return disclosure ? [{ ...disclosure, index }] : [];
        }),
    );
