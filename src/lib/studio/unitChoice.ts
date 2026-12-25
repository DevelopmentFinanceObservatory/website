/**
 * The pure half of the unit choice (UnitChoice.tsx): the chips a unit
 * question shows (currency, prices and, for constant prices, the base year),
 * the rows each chip's list offers, and the unit a pick moves to. Every pick
 * lands on a unit the offer serves: a currency that lacks the price basis in
 * force takes one it has, and a base year the new currency does not take
 * becomes the nearest one it does, which its chip shows.
 */

import { capitalise } from '../capitalise.ts';
import { type YearSpan, yearsIn } from '../yearSpans.ts';
import type { UnitAnswer, UnitChoice, UnitCurrency, UnitOffer, UnitPrices } from './wire.ts';

export type UnitChipKey = 'currency' | 'prices' | 'year';

/** One chip: what it shows and the name of what it sets. */
export type UnitChip = { key: UnitChipKey; label: string; name: string };

/** One row of a chip's list: the value a pick sets and the words it shows. */
export type UnitRow<TValue> = { value: TValue; label: string };

const LOCALE = 'en-GB';

const PRICES: UnitPrices[] = ['current', 'constant'];

const PRICES_CHIP: Record<UnitPrices, string> = { current: 'Current', constant: 'Constant' };

const PRICES_ROW: Record<UnitPrices, string> = {
    current: 'Current prices',
    constant: 'Constant prices',
};

/** The offered currency with `code`, if any. */
export const offeredCurrency = (offer: UnitOffer, code: string): UnitCurrency | undefined =>
    offer.currencies.find((currency) => currency.code === code);

/** The currency as a chip or row shows it: Search's noun, capitalised. */
export const currencyLabel = (offer: UnitOffer, code: string): string =>
    capitalise(offeredCurrency(offer, code)?.name ?? code);

/** The spans of base years `currency`'s constant prices take, ascending. An
 *  offer that states only its first and last year reads as one span. */
const yearSpans = (currency: UnitCurrency | undefined): YearSpan[] => {
    if (!currency?.prices.includes('constant')) return [];

    const { base_years: spans, base_year_min: from, base_year_max: to } = currency;

    return spans ?? (from != null && to != null ? [{ from, to }] : []);
};

/** The spans of base years the unit's currency takes, ascending. */
export const baseYearSpans = (offer: UnitOffer, unit: UnitChoice): YearSpan[] =>
    yearSpans(offeredCurrency(offer, unit.currency));

/** The chips for `unit`: currency and prices, and the base year when the
 *  prices are constant. */
export const unitChips = (offer: UnitOffer, unit: UnitChoice): UnitChip[] => [
    { key: 'currency', label: currencyLabel(offer, unit.currency), name: 'Currency' },
    { key: 'prices', label: PRICES_CHIP[unit.prices], name: 'Prices' },
    ...(unit.prices === 'constant' && unit.base_year != null
        ? [{ key: 'year' as const, label: `${unit.base_year} prices`, name: 'Base year' }]
        : []),
];

/** The currency list: the offered presets, then, closed, the currency in
 *  force when it is not a preset, or, opened to any currency, every other
 *  offered currency by name. */
export const currencyRows = (
    offer: UnitOffer,
    unit: UnitChoice,
    all: boolean,
): UnitRow<string>[] => {
    const presets = [...new Set(offer.presets)].filter((code) => offeredCurrency(offer, code));
    const row = (code: string): UnitRow<string> => ({
        value: code,
        label: currencyLabel(offer, code),
    });

    if (!all) {
        const shown = presets.includes(unit.currency) ? presets : [...presets, unit.currency];

        return shown.map(row);
    }

    const rest = offer.currencies
        .filter(({ code }) => !presets.includes(code))
        .map(({ code }) => row(code))
        .toSorted((a, b) => a.label.localeCompare(b.label, LOCALE));

    return [...presets.map(row), ...rest];
};

/** The price bases the unit's currency serves, current first. Constant prices
 *  with no base year to take are left out, since picking them changes nothing. */
export const priceRows = (offer: UnitOffer, unit: UnitChoice): UnitRow<UnitPrices>[] => {
    const served = offeredCurrency(offer, unit.currency)?.prices ?? [];

    return PRICES.filter(
        (prices) => served.includes(prices) && withPrices(offer, unit, prices).prices === prices,
    ).map((prices) => ({
        value: prices,
        label: PRICES_ROW[prices],
    }));
};

/** The base years the unit's currency takes, newest first. */
export const baseYears = (offer: UnitOffer, unit: UnitChoice): number[] =>
    yearsIn(baseYearSpans(offer, unit));

// The year of `years` (newest first) nearest `wanted`, the newer of two as near.
const nearestYear = (years: number[], wanted: number): number =>
    years.reduce(
        (best, year) => (Math.abs(year - wanted) < Math.abs(best - wanted) ? year : best),
        years[0] ?? wanted,
    );

/** Whether any of `texts` holds the typed `query`, ignoring case and the
 *  spaces around it. An empty query matches everything. */
export const matchesQuery = (query: string, ...texts: string[]): boolean => {
    const needle = query.trim().toLowerCase();

    return !needle || texts.some((text) => text.toLowerCase().includes(needle));
};

// The unit `currency` serves at `prices`, keeping `year` (else the offer's
// starting base year, else the newest) where the currency takes it, else the
// nearest it takes. A
// constant basis with no year to take falls back to current prices. Null
// when the currency serves neither, so a caller keeps the unit it has.
const settle = (
    offer: UnitOffer,
    currency: UnitCurrency,
    prices: UnitPrices,
    year: number | null | undefined,
): UnitChoice | null => {
    if (prices === 'current') {
        return { currency: currency.code, prices };
    }

    const years = yearsIn(yearSpans(currency));
    const wanted = year ?? offer.start.base_year ?? years[0];

    if (wanted == null) {
        return currency.prices.includes('current')
            ? { currency: currency.code, prices: 'current' }
            : null;
    }

    return {
        currency: currency.code,
        prices,
        base_year: nearestYear(years, wanted),
    };
};

/** The unit after picking currency `code`: its basis kept when the new
 *  currency serves it, else the one it does, and a constant base year it does
 *  not take moved to the nearest it does. */
export const withCurrency = (offer: UnitOffer, unit: UnitChoice, code: string): UnitChoice => {
    const currency = offeredCurrency(offer, code);

    if (!currency) {
        return unit;
    }

    const prices = currency.prices.includes(unit.prices) ? unit.prices : currency.prices[0];

    return (prices && settle(offer, currency, prices, unit.base_year)) || unit;
};

/** The unit after picking a price basis: a constant basis takes the base
 *  year in force, else the offer's starting one, or the nearest the currency
 *  takes. */
export const withPrices = (offer: UnitOffer, unit: UnitChoice, prices: UnitPrices): UnitChoice => {
    const currency = offeredCurrency(offer, unit.currency);

    return (
        (currency?.prices.includes(prices) && settle(offer, currency, prices, unit.base_year)) ||
        unit
    );
};

/** The unit after picking a base year. */
export const withBaseYear = (unit: UnitChoice, year: number): UnitChoice =>
    unit.prices === 'constant' ? { ...unit, base_year: year } : unit;

/** Whether the offer serves `unit`: an offered currency at a basis it
 *  serves, with a base year it takes on constant prices and none on current
 *  prices. */
export const servesUnit = (offer: UnitOffer, unit: UnitChoice): boolean => {
    const currency = offeredCurrency(offer, unit.currency);

    if (!currency?.prices.includes(unit.prices)) {
        return false;
    }

    if (unit.prices === 'current') {
        return unit.base_year == null;
    }

    const year = unit.base_year;
    const years = yearsIn(yearSpans(currency));

    return year != null && Number.isInteger(year) && (years.length === 0 || years.includes(year));
};

/** Whether `unit` differs from `start`. The base year counts only on
 *  constant prices. */
export const unitChanged = (start: UnitChoice, unit: UnitChoice): boolean =>
    start.currency !== unit.currency ||
    start.prices !== unit.prices ||
    (unit.prices === 'constant' && start.base_year !== unit.base_year);

/** The unit in words: "Constant 2023 US dollars", "Current US dollars". */
export const unitText = (offer: UnitOffer, unit: UnitChoice): string => {
    const name = offeredCurrency(offer, unit.currency)?.name ?? unit.currency;

    return unit.prices === 'constant'
        ? `Constant ${unit.base_year ?? ''} ${name}`.replace(/\s+/g, ' ')
        : `Current ${name}`;
};

/** The answer a unit question sends for `unit`; a current unit carries no
 *  base year. */
export const unitAnswer = (unit: UnitChoice): UnitAnswer =>
    unit.prices === 'constant'
        ? { kind: 'unit', currency: unit.currency, prices: unit.prices, base_year: unit.base_year }
        : { kind: 'unit', currency: unit.currency, prices: unit.prices };
