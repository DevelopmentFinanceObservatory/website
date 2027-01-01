/**
 * The pure half of the unit choice (UnitChoice.tsx). Every pick lands on a unit the offer serves: a
 * currency that lacks the price basis in force takes one it has, and a base year the new currency
 * does not take becomes the nearest one it does.
 */

import { capitalise } from '../capitalise.ts';
import { type YearSpan, yearsIn } from '../yearSpans.ts';
import type { UnitAnswer, UnitChoice, UnitCurrency, UnitOffer, UnitPrices } from './wire.ts';

export type UnitChipKey = 'currency' | 'prices' | 'year';

export type UnitChip = { key: UnitChipKey; label: string; name: string };

export type UnitRow<TValue> = { value: TValue; label: string };

const LOCALE = 'en-GB';

const PRICES: UnitPrices[] = ['current', 'constant'];

const PRICES_CHIP: Record<UnitPrices, string> = { current: 'Current', constant: 'Constant' };

const PRICES_ROW: Record<UnitPrices, string> = {
    current: 'Current prices',
    constant: 'Constant prices',
};

export const offeredCurrency = (offer: UnitOffer, code: string): UnitCurrency | undefined =>
    offer.currencies.find((currency) => currency.code === code);

export const currencyLabel = (offer: UnitOffer, code: string): string =>
    capitalise(offeredCurrency(offer, code)?.name ?? code);

/** An offer that states only its first and last year reads as one span. */
const yearSpans = (currency: UnitCurrency | undefined): YearSpan[] => {
    if (!currency?.prices.includes('constant')) return [];

    const { base_years: spans, base_year_min: from, base_year_max: to } = currency;

    return spans ?? (from != null && to != null ? [{ from, to }] : []);
};

export const baseYearSpans = (offer: UnitOffer, unit: UnitChoice): YearSpan[] =>
    yearSpans(offeredCurrency(offer, unit.currency));

export const unitChips = (offer: UnitOffer, unit: UnitChoice): UnitChip[] => [
    { key: 'currency', label: currencyLabel(offer, unit.currency), name: 'Currency' },
    { key: 'prices', label: PRICES_CHIP[unit.prices], name: 'Prices' },
    ...(unit.prices === 'constant' && unit.base_year != null
        ? [{ key: 'year' as const, label: `${unit.base_year} prices`, name: 'Base year' }]
        : []),
];

/** The offered presets, then, closed, the currency in force when it is not a preset, or, opened to
 *  any currency, every other offered currency by name. */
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

/** Constant prices with no base year to take are left out, since picking them changes nothing. */
export const priceRows = (offer: UnitOffer, unit: UnitChoice): UnitRow<UnitPrices>[] => {
    const served = offeredCurrency(offer, unit.currency)?.prices ?? [];

    return PRICES.filter(
        (prices) => served.includes(prices) && withPrices(offer, unit, prices).prices === prices,
    ).map((prices) => ({
        value: prices,
        label: PRICES_ROW[prices],
    }));
};

export const baseYears = (offer: UnitOffer, unit: UnitChoice): number[] =>
    yearsIn(baseYearSpans(offer, unit));

const nearestYear = (years: number[], wanted: number): number =>
    years.reduce(
        (best, year) => (Math.abs(year - wanted) < Math.abs(best - wanted) ? year : best),
        years[0] ?? wanted,
    );

export const matchesQuery = (query: string, ...texts: string[]): boolean => {
    const needle = query.trim().toLowerCase();

    return !needle || texts.some((text) => text.toLowerCase().includes(needle));
};

// Keeps `year`, else the offer's starting base year, else the newest, or the nearest the currency
// takes. A constant basis with no year to take falls back to current prices. Null when the currency
// serves neither, so a caller keeps the unit it has.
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

export const withCurrency = (offer: UnitOffer, unit: UnitChoice, code: string): UnitChoice => {
    const currency = offeredCurrency(offer, code);

    if (!currency) {
        return unit;
    }

    const prices = currency.prices.includes(unit.prices) ? unit.prices : currency.prices[0];

    return (prices && settle(offer, currency, prices, unit.base_year)) || unit;
};

export const withPrices = (offer: UnitOffer, unit: UnitChoice, prices: UnitPrices): UnitChoice => {
    const currency = offeredCurrency(offer, unit.currency);

    return (
        (currency?.prices.includes(prices) && settle(offer, currency, prices, unit.base_year)) ||
        unit
    );
};

export const withBaseYear = (unit: UnitChoice, year: number): UnitChoice =>
    unit.prices === 'constant' ? { ...unit, base_year: year } : unit;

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

/** The base year counts only on constant prices. */
export const unitChanged = (start: UnitChoice, unit: UnitChoice): boolean =>
    start.currency !== unit.currency ||
    start.prices !== unit.prices ||
    (unit.prices === 'constant' && start.base_year !== unit.base_year);

export const unitText = (offer: UnitOffer, unit: UnitChoice): string => {
    const name = offeredCurrency(offer, unit.currency)?.name ?? unit.currency;

    return unit.prices === 'constant'
        ? `Constant ${unit.base_year ?? ''} ${name}`.replace(/\s+/g, ' ')
        : `Current ${name}`;
};

export const unitAnswer = (unit: UnitChoice): UnitAnswer =>
    unit.prices === 'constant'
        ? { kind: 'unit', currency: unit.currency, prices: unit.prices, base_year: unit.base_year }
        : { kind: 'unit', currency: unit.currency, prices: unit.prices };
