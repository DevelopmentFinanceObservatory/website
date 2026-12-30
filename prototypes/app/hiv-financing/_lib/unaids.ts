// The UNAIDS figures by country, derived at build time from the rows of the reads in
// _data/refs.json (./figures.ts).
import type { Country, UnaidsFigures } from '../_data/types.ts';

import { pythonRound } from '#lib/round.ts';

/** A country with its UNAIDS figures joined on. */
export type UnaidsCountry = Country & UnaidsFigures;

/** What the UNAIDS notes read: a country's name with its figures. */
export type NamedFigures = Pick<Country, 'iso3' | 'name'> & UnaidsFigures;

/** One row of a read, as `Dataset.toRows()` gives it. */
export type UnaidsRow = Readonly<Record<string, unknown>>;

/** The rows of the three reads, keyed as in refs.json. */
export type UnaidsRows = {
    plhiv: readonly UnaidsRow[];
    art: readonly UnaidsRow[];
    deaths: readonly UnaidsRow[];
};

const COUNTRY = 'country/';

/** Why the rows of a read gave no figures: a second row for one place and year, a row whose year
 *  is not a whole number or whose value is neither a number nor null, or a country the page keeps
 *  that the read's definition does not name or that the UN source may have refused. */
export type UnaidsRowsErrorCode =
    | 'unaids_repeated_year'
    | 'unaids_unreadable_row'
    | 'unaids_place_not_read'
    | 'unaids_place_refused';

/** The rows of a read break what `unaidsByCountry` assumes. */
export class UnaidsRowsError extends Error {
    readonly code: UnaidsRowsErrorCode;

    constructor(code: UnaidsRowsErrorCode, message: string) {
        super(message);
        this.name = 'UnaidsRowsError';
        this.code = code;
    }
}

/** A read's values by year for one place. A row with a null or NaN value counts as no figure. */
const yearly = (rows: readonly UnaidsRow[], place: string): Map<number, number> => {
    const values = new Map<number, number>();

    for (const row of rows) {
        if (row.observationAbout !== place) {
            continue;
        }

        const { value } = row;
        // DFO writes a year as text.
        const year = Number(row.time_period ?? Number.NaN);

        if (value === null || Number.isNaN(value)) {
            continue;
        }

        if (!Number.isInteger(year) || typeof value !== 'number') {
            throw new UnaidsRowsError(
                'unaids_unreadable_row',
                `${place}: a row with time_period ${String(row.time_period)} and value ${String(value)}`,
            );
        }

        if (values.has(year)) {
            throw new UnaidsRowsError(
                'unaids_repeated_year',
                `${place}: more than one row for ${year}`,
            );
        }

        values.set(year, value);
    }

    return values;
};

/**
 * The UNAIDS figures the page shows for each of `iso3s`, from the rows of the three reads.
 * A row counts for a country when its `observationAbout` is exactly `country/<iso3>`, so the
 * regions and other places in the reads drop out. People living with HIV and treatment
 * coverage are the last year's, rounded to a whole number and to one decimal; deaths are one
 * per year of `years`, rounded to a whole number. A missing figure is null.
 *
 * @throws {UnaidsRowsError} A place has two rows for one year, or a row it cannot read.
 */
export const unaidsByCountry = (
    iso3s: readonly string[],
    rows: UnaidsRows,
    years: readonly number[],
): Record<string, UnaidsFigures> => {
    const last = years.at(-1);

    if (last === undefined) {
        throw new Error('no years');
    }

    return Object.fromEntries(
        iso3s.map((iso3) => {
            const place = COUNTRY + iso3;
            const [people, coverage, died] = [rows.plhiv, rows.art, rows.deaths].map((read) =>
                yearly(read, place),
            );
            const at = (values: Map<number, number> | undefined, year: number, digits = 0) => {
                const value = values?.get(year);

                return value === undefined ? null : pythonRound(value, digits);
            };

            return [
                iso3,
                {
                    plhiv: at(people, last),
                    art: at(coverage, last, 1),
                    deaths: years.map((year) => at(died, year)),
                },
            ];
        }),
    );
};

/** Each country with its figures, or with every figure null where `figures` lacks it. */
export const joinUnaids = <TCountry extends Pick<Country, 'iso3'>>(
    countries: readonly TCountry[],
    figures: Readonly<Record<string, UnaidsFigures>>,
    years: readonly number[],
): (TCountry & UnaidsFigures)[] =>
    countries.map((country) => ({
        ...country,
        ...(figures[country.iso3] ?? {
            plhiv: null,
            art: null,
            deaths: years.map(() => null),
        }),
    }));
