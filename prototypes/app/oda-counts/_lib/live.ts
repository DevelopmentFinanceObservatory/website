// The live half of the page: the unit a reader picks, the datasets that hold every donor's
// figures in it, and the picker's offer, which the build reads from DFO's currency options.
// A picked unit is an edit of each series' current-price dataset (`POST /v2/datasets`), whose
// latest version the page then reads, so one fetch of a unit serves every donor.
import type { Client } from '@developmentfinance/client';
import { RateLimitError } from '@developmentfinance/client/errors';
import type { Row } from '@developmentfinance/client/types';

import { isDatasetId } from '#lib/liveRead.ts';
import type { Lane, Pacer } from '#lib/pacing.ts';
import { unitOf } from '#lib/unit.ts';

import { MONETARY } from './derive.ts';

import type {
    ByYear,
    CountsData,
    Donor,
    LiveData,
    LiveSeries,
    Offer,
    OfferedCurrency,
    Prices,
    SeriesKey,
    Years,
} from '../_data/types.ts';

/** A currency and price basis, with the base year constant prices are in. */
export type Unit = { currency: string; prices: Prices; baseYear: number };

/** The currency the built figures are in, at current prices and constant prices of their base
 *  year. */
export const BUILT_CURRENCY = 'USD';

/** The unit the page opens in. */
export const builtUnit = (data: CountsData): Unit => ({
    currency: BUILT_CURRENCY,
    prices: 'current',
    baseYear: data.baseYear,
});

/** Whether the built figures hold `unit`'s, so the page needs no request for them. */
export const isBuilt = (unit: Unit, data: CountsData): boolean =>
    unit.currency === BUILT_CURRENCY &&
    (unit.prices === 'current' || unit.baseYear === data.baseYear);

/** One price basis of a unit's pair: the unit's own, or the other one at the same base year. */
export const withPrices = (unit: Unit, prices: Prices): Unit => ({ ...unit, prices });

/** One donor in one unit, as the page picks or shows it. */
export type Shown = { donorId: string; unit: Unit };

/**
 * Where the page stands when its counts change under the reader's last `pick`, as after a read
 * again: conversions fetched for the old counts no longer apply, so a pick the new counts hold
 * shows at once, and any other shows its donor in the built currency at the pick's prices while
 * the pick is fetched again. With no pick, the page opens on `start`.
 */
export const resumePick = (
    pick: Shown | null,
    start: Shown,
    data: CountsData,
): { picked: Shown; shown: Shown } => {
    if (pick === null) {
        return { picked: start, shown: start };
    }

    if (isBuilt(pick.unit, data)) {
        return { picked: pick, shown: pick };
    }

    return {
        picked: pick,
        shown: { donorId: pick.donorId, unit: withPrices(builtUnit(data), pick.unit.prices) },
    };
};

/** The key every donor's figures in one currency at one price basis are cached under. */
export const basisKey = (unit: Unit): string =>
    unit.prices === 'current'
        ? `${unit.currency} current`
        : `${unit.currency} constant ${unit.baseYear}`;

/** The edit of a series' dataset that states `unit`, over the years DFO can convert when some of
 *  the series' years have no exchange rate, since DFO refuses a unit over a year without one. */
export const unitEdit = ({ key, dataset }: LiveSeries, unit: Unit, offer: Offer) => {
    const window = offer.currencies.find(({ code }) => code === unit.currency)?.windows[
        unit.prices
    ]?.[key];

    return {
        base: dataset,
        set: {
            unit:
                unit.prices === 'current'
                    ? { currency: unit.currency, prices: unit.prices }
                    : {
                          currency: unit.currency,
                          prices: unit.prices,
                          base_year: unit.baseYear,
                      },
            ...(window && { window: { kind: 'range', ...window } }),
        },
    };
};

/**
 * Why the page refused DFO's figures in a unit:
 *
 * - `dataset`: the edit's answer names no dataset.
 * - `unit`: a row is in another unit than the one asked for.
 * - `empty`: the version holds no figure.
 * - `two_values`: two rows hold a figure for one donor in one year.
 */
export type RefusalCode = 'dataset' | 'unit' | 'empty' | 'two_values';

/** Figures the page will not show, with the reason as `code`. */
export class ConversionRefusalError extends Error {
    readonly code: RefusalCode;

    constructor(code: RefusalCode, message: string) {
        super(message);
        this.name = 'ConversionRefusalError';
        this.code = code;
    }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value);

/** One series in one unit: each donor's figures by year, by donor id. */
export type SeriesByDonor = ReadonlyMap<string, ByYear>;

/**
 * Reads each donor's figures of series `key` by year of `years`, in millions, from the rows of
 * its version in `unit`. A year with no figure is null.
 *
 * @throws {ConversionRefusalError} Rows in another unit (`unit`), without a figure (`empty`), or
 *   with two for one donor and year (`two_values`).
 */
export const seriesFromRows = (
    rows: readonly Row[],
    key: SeriesKey,
    years: readonly number[],
    unit: Unit,
): SeriesByDonor => {
    const donors = new Map<string, ByYear>();

    for (const row of rows) {
        const { value } = row;

        if (typeof value !== 'number' || Number.isNaN(value)) {
            continue;
        }

        const found = unitOf(row);

        if (
            found?.currency !== unit.currency ||
            found.prices !== unit.prices ||
            (unit.prices === 'constant' && found.baseYear !== unit.baseYear)
        ) {
            throw new ConversionRefusalError(
                'unit',
                `DFO served ${key} in ${String(row.unit)}, not ${basisKey(unit)}.`,
            );
        }

        const donorId = String(row.financingProvider);
        const values = donors.get(donorId) ?? years.map(() => null);
        const at = years.indexOf(Number(row.time_period));

        donors.set(donorId, values);

        if (at === -1) {
            continue;
        }

        if (values[at] != null) {
            throw new ConversionRefusalError(
                'two_values',
                `DFO served two values for ${key}, ${donorId} in ${years[at]}.`,
            );
        }

        values[at] = value / 1e6;
    }

    if (donors.size === 0) {
        throw new ConversionRefusalError('empty', `DFO served no figure for ${key}.`);
    }

    return donors;
};

/** The part of a client a conversion uses. */
export type Converter = Pick<Client, 'fetch' | 'request'>;

/** Every series in one unit, for every donor. */
export type UnitFigures = Record<SeriesKey, SeriesByDonor>;

/**
 * Fetches every series in `unit`, for every donor: the edit that names each series' dataset in the
 * unit, then that dataset's latest version, sent together, each series through `lane`. DFO builds a
 * version the first time anyone asks for one. A series may take `timeoutMs` from the moment it
 * leaves the lane's queue. Rejects with the first error, as the client raises it (`RateLimitError`
 * when DFO refused the address), or as `seriesFromRows` refuses the rows. That first failure, or an
 * abort of `signal`, aborts the other series and takes those still queued out of the lane, so no
 * request goes out after it.
 */
export const fetchUnit = async ({
    client,
    lane,
    live: { series, offer },
    unit,
    years,
    timeoutMs,
    signal,
}: {
    client: Converter;
    lane: Lane;
    live: LiveData;
    unit: Unit;
    years: readonly number[];
    timeoutMs: number;
    signal: AbortSignal;
}): Promise<UnitFigures> => {
    // One controller for the pick's requests, so the page needs no AbortSignal.any, which older
    // browsers lack.
    const pick = new AbortController();
    const abortPick = () => pick.abort(signal.reason);

    if (signal.aborted) {
        abortPick();
    } else {
        signal.addEventListener('abort', abortPick, { once: true });
    }

    const convert = async (one: LiveSeries): Promise<[SeriesKey, SeriesByDonor]> => {
        const request = new AbortController();
        const abortRequest = () => request.abort(pick.signal.reason);
        const timer = setTimeout(
            () =>
                request.abort(
                    new DOMException(`No answer within ${timeoutMs} ms.`, 'TimeoutError'),
                ),
            timeoutMs,
        );

        pick.signal.addEventListener('abort', abortRequest, { once: true });

        try {
            const response = await client.request('POST', '/datasets', {
                json: unitEdit(one, unit, offer),
                signal: request.signal,
            });
            const body: unknown = response.json();

            if (!isRecord(body) || !isDatasetId(body.id)) {
                throw new ConversionRefusalError(
                    'dataset',
                    `DFO answered ${response.status} to the edit of ${one.key}, naming no dataset.`,
                );
            }

            const data = await client.fetch(body.id, { signal: request.signal });

            return [one.key, seriesFromRows(await data.toRows(), one.key, years, unit)];
        } catch (error) {
            // Before the lane passes this slot on, so no queued sibling starts.
            pick.abort(error);
            throw error;
        } finally {
            clearTimeout(timer);
            pick.signal.removeEventListener('abort', abortRequest);
        }
    };

    try {
        const parts = await Promise.all(
            series.map((one) => lane.run(() => convert(one), pick.signal)),
        );

        // `series` holds every SeriesKey once (`seriesFromRefs`).
        return Object.fromEntries(parts) as UnitFigures;
    } finally {
        signal.removeEventListener('abort', abortPick);
    }
};

/**
 * Whether DFO's limits stopped a pick, so that waiting a minute helps: DFO refused the address, or
 * a series ran out of time while the address had no allowance left, as when `pacer` held its
 * request for the next minute's. Any other failure is none of the limits' doing, even one that
 * comes while the allowance is spent.
 */
export const wasLimited = (error: unknown, pacer: Pick<Pacer, 'allowance'>): boolean =>
    error instanceof RateLimitError ||
    (error instanceof DOMException &&
        error.name === 'TimeoutError' &&
        (['write', 'versions'] as const).some(
            (surface) => pacer.allowance(surface)?.remaining === 0,
        ));

/** A donor's live series at one price basis, each by year. */
export type LiveBasis = Record<SeriesKey, ByYear>;

/** `donorId`'s series out of every donor's, null in every year of a series that lacks it. */
export const basisOf = (
    figures: UnitFigures,
    donorId: string,
    years: readonly number[],
): LiveBasis =>
    Object.fromEntries(
        Object.entries(figures).map(([key, byDonor]) => [
            key,
            byDonor.get(donorId) ?? years.map(() => null),
        ]),
    ) as LiveBasis;

/** `live` with null wherever `built` is null, so a converted figure never appears for a
 * donor-year the built figures leave blank, such as a group total that sums only some members. */
export const maskTo = (built: ByYear, live: ByYear): ByYear =>
    built.map((value, index) => (value === null ? null : (live[index] ?? null)));

/**
 * `donor` in a live unit: each series at each price basis from `bases`, masked to the
 * built figures at that basis. A basis not yet fetched is null in every year.
 */
export const liveDonor = (donor: Donor, bases: Partial<Record<Prices, LiveBasis>>): Donor => {
    const series = Object.fromEntries(
        Object.entries(donor.series).map(([key, byPrices]) => [
            key,
            {
                current: maskTo(
                    byPrices.current,
                    bases.current?.[key as SeriesKey] ?? byPrices.current.map(() => null),
                ),
                constant: maskTo(
                    byPrices.constant,
                    bases.constant?.[key as SeriesKey] ?? byPrices.constant.map(() => null),
                ),
            },
        ]),
    ) as Donor['series'];

    return { ...donor, series };
};

/** The currencies of the 32 DAC members, the only currencies the page converts to. DAC1
 *  publishes their exchange rates itself. ONE's tables take every other rate from the IMF. */
export const DAC_CURRENCIES: readonly string[] = [
    'USD', // United States
    'EUR', // 20 members, among them the EU institutions
    'GBP', // United Kingdom
    'JPY', // Japan
    'CAD', // Canada
    'AUD', // Australia
    'NZD', // New Zealand
    'CHF', // Switzerland
    'NOK', // Norway
    'SEK', // Sweden
    'DKK', // Denmark
    'ISK', // Iceland
    'KRW', // Korea
    'CZK', // Czechia
    'HUF', // Hungary
    'PLN', // Poland
];

/** Each monetary series and its current-price dataset, whose edits hold the series in any unit,
 *  from `refs` (refs.json's `data`).
 *  @throws When refs.json lacks a series. */
export const seriesFromRefs = (refs: Readonly<Record<string, { dataset: string }>>): LiveSeries[] =>
    MONETARY.map((key) => {
        const dataset = refs[`${key}/current`]?.dataset;

        if (dataset === undefined) {
            throw new Error(`refs.json holds no ${key}/current`);
        }

        return { key, dataset };
    });

const yearsAt = (value: unknown): Years | null =>
    isRecord(value) && typeof value.from === 'number' && typeof value.to === 'number'
        ? { from: value.from, to: value.to }
        : null;

/** One currency as one series' options state it: whether it converts at each price basis, the
 *  base years, and the years each basis is cut to where a rate is missing. */
type SeriesCurrency = {
    code: string;
    noun: string;
    current: boolean;
    baseYears: { min: number; max: number } | null;
    windows: Partial<Record<Prices, Years>>;
};

/** One item of `GET /v2/datasets/{id}/options?axis=currency`.
 *  @throws When it is not a currency. */
const currencyOf = (item: unknown): SeriesCurrency => {
    if (!isRecord(item) || typeof item.id !== 'string' || typeof item.label !== 'string') {
        throw new Error(`${JSON.stringify(item)} is not a currency option.`);
    }

    const { id: code, label: noun, current, constant } = item;
    const spans =
        isRecord(constant) && Array.isArray(constant.base_years)
            ? constant.base_years.map(yearsAt).filter((span) => span !== null)
            : [];
    const window = (offer: unknown): Years | null =>
        isRecord(offer) && offer.years_without_rate !== undefined ? yearsAt(offer.coverage) : null;
    const [currentWindow, constantWindow] = [window(current), window(constant)];

    return {
        code,
        noun,
        current: isRecord(current),
        baseYears:
            spans.length === 0
                ? null
                : {
                      min: Math.min(...spans.map(({ from }) => from)),
                      max: Math.max(...spans.map(({ to }) => to)),
                  },
        windows: {
            ...(currentWindow && { current: currentWindow }),
            ...(constantWindow && { constant: constantWindow }),
        },
    };
};

/**
 * The offer every monetary series shares, from the items of each series' currency options, cut to
 * the DAC members' currencies. A price basis and a base year stay in it when every series converts
 * at them.
 *
 * @throws An item that is not a currency, no series, or a DAC currency some series does not
 *   convert to.
 */
export const offerFromOptions = (
    answers: readonly { key: SeriesKey; items: readonly unknown[] }[],
): Offer => {
    const offers = answers.map(({ key, items }) => ({
        key,
        currencies: new Map(items.map(currencyOf).map((currency) => [currency.code, currency])),
    }));
    const [first] = offers;

    if (first === undefined) {
        throw new Error('No series states the currencies it converts to.');
    }

    const missing = DAC_CURRENCIES.filter((code) =>
        offers.some(({ currencies }) => !currencies.has(code)),
    );

    if (missing.length > 0) {
        throw new Error(`DFO offers no conversion to ${missing.join(', ')}.`);
    }

    const shared = (code: string): OfferedCurrency => {
        const each = offers.map(({ key, currencies }) => ({ key, ...currencies.get(code)! }));
        const runs = each.map(({ baseYears }) => baseYears);
        const min = Math.max(...runs.map((run) => run?.min ?? Infinity));
        const max = Math.min(...runs.map((run) => run?.max ?? -Infinity));
        const windows = (prices: Prices): Partial<Record<SeriesKey, Years>> =>
            Object.fromEntries(
                each.flatMap(({ key, windows: { [prices]: years } }) =>
                    years === undefined ? [] : [[key, years]],
                ),
            );

        return {
            code,
            noun: each[0]!.noun,
            current: each.every(({ current }) => current),
            baseYears: min <= max ? { min, max } : null,
            windows: { current: windows('current'), constant: windows('constant') },
        };
    };

    return {
        currencies: [...first.currencies.keys()]
            .filter((code) => DAC_CURRENCIES.includes(code))
            .map(shared),
    };
};

/** The price bases a currency converts the series at, and its run of base years. */
export type PriceBases = { current: boolean; baseYears: { min: number; max: number } | null };

/** What `offer` converts `code` at; neither basis for a currency it does not hold. */
export const priceBases = (offer: Offer, code: string): PriceBases => {
    const { current = false, baseYears = null } =
        offer.currencies.find((entry) => entry.code === code) ?? {};

    return { current, baseYears };
};

/** A base year typed into the picker, or null unless it is four digits inside the run. */
export const validBaseYear = (text: string, bases: PriceBases): number | null => {
    if (bases.baseYears === null || !/^\d{4}$/.test(text.trim())) {
        return null;
    }

    const year = Number(text);

    return year >= bases.baseYears.min && year <= bases.baseYears.max ? year : null;
};

const clamp = (year: number, { min, max }: { min: number; max: number }): number =>
    Math.min(Math.max(year, min), max);

/**
 * The unit a currency pick moves to: the new currency at the current unit's price basis
 * where it converts at it, else at the basis it does, with the base year moved inside the
 * currency's run. Null when the currency converts at neither basis.
 */
export const pickCurrency = (unit: Unit, code: string, offer: Offer): Unit | null => {
    const bases = priceBases(offer, code);
    const baseYear = bases.baseYears ? clamp(unit.baseYear, bases.baseYears) : unit.baseYear;

    if (bases.baseYears && (unit.prices === 'constant' || !bases.current)) {
        return { currency: code, prices: 'constant', baseYear };
    }

    return bases.current ? { currency: code, prices: 'current', baseYear } : null;
};

/** One currency the picker lists: its plural name, capitalised, and its code. */
export type CurrencyOption = { code: string; name: string };

const capitalise = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

/** The plural noun `offer` names a currency by ("euros"), or its code. */
export const currencyNoun = (offer: Offer, code: string): string =>
    offer.currencies.find((entry) => entry.code === code)?.noun ?? code;

/** Lower case without accents, so "real" finds "reais". */
const fold = (text: string): string =>
    text
        .normalize('NFD')
        .replace(/\p{Diacritic}/gu, '')
        .toLowerCase();

/** Every currency `offer` holds whose name or code contains `query`, by name. */
export const currencyMatches = (offer: Offer, query: string): CurrencyOption[] => {
    const needle = fold(query.trim());

    return offer.currencies
        .map(({ code, noun }) => ({ code, name: capitalise(noun) }))
        .filter(({ code, name }) => fold(code).includes(needle) || fold(name).includes(needle))
        .toSorted((a, b) => a.name.localeCompare(b.name, 'en-GB'));
};

/** "current US dollars", "constant 2023 euros". */
export const unitPhrase = (unit: Unit, offer: Offer): string => {
    const noun = currencyNoun(offer, unit.currency);

    return unit.prices === 'current' ? `current ${noun}` : `constant ${unit.baseYear} ${noun}`;
};

/** "Current US dollars", "Constant 2023 euros". */
export const unitTitle = (unit: Unit, offer: Offer): string => capitalise(unitPhrase(unit, offer));
