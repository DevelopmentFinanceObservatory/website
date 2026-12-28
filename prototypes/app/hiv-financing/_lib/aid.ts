// The aid figures: the sums the page takes of its aid reads, the names it prints from the aid
// read's labels, and the derivation of the figures from the sums. The page sums the reads itself,
// because DFO's steps do not filter on the kind of a recipient, which its rows state. A read
// leaves the type of finance and the cooperation modality open, so one provider, recipient and
// year has a row for each statistical variable, and their sum is the cell's aid. DFO's own sums of
// the aid read by type of finance check the page's (`checkAgainstDfo`) and give the loans. The
// build runs all this (./figures.ts), and fails when the rows break what it assumes.
import type {
    HivData,
    Lender,
    OtherProvider,
    ProviderKey,
    ProviderSeries,
} from '../_data/types.ts';

import { pythonRound } from '#lib/round.ts';
import { unitOf } from '#lib/unit.ts';

const COUNTRY = 'country/';
const US = 'country/USA';
const GLOBAL_FUND = 'GlobalFund';
const PROVIDER = 'financingProvider';
const RECIPIENT = 'financingRecipient';
/** The statistical variable of a base dataset's row. */
const VARIABLE = 'stat_var';
/** The type of finance of a row of DFO's sums by it, and the code of ODA loans. */
const FINANCE = 'stat_var_crsTypeOfFinance';
const FINANCE_CODE = 'CRSTypeOfFinance';
const LOANS = 'CRSTypeOfFinance421';
const PROVIDER_KEYS: readonly ProviderKey[] = ['us', 'globalFund', 'other'];
const MIN_AID = 1_000_000;

/** The years every series covers. */
export const YEARS: readonly number[] = Array.from({ length: 10 }, (_, index) => 2015 + index);

/** The base year of the constant US dollars the aid reads are in. */
export const PRICE_BASE = 2024;

/** The names the page prints for these recipient countries, by ISO code, where the aid read's
 *  label is dated or clumsy. */
export const NAME_OVERRIDES: Readonly<Record<string, string>> = {
    CHN: 'China',
    CIV: "Côte d'Ivoire",
    COD: 'DR Congo',
    MMR: 'Myanmar',
    SWZ: 'Eswatini',
    TUR: 'Türkiye',
};
/** The lede says the United States and the Global Fund disbursed almost all HIV aid recorded
 *  for countries in the last year. */
const ALMOST_ALL = 0.95;
/** How to interpret says the Global Fund recorded its multi-disease grants mostly under 12250
 *  to 2019 and mostly under 12110 from this year. */
const GF_SWITCH_YEAR = 2020;

/** DFO's rows mark a recipient country as a party and a region or no country as residual. The
 *  derivation checks that the parties are the `country/` recipients. */
const RECIPIENT_KIND = 'financingRecipient_party_kind';
const PARTY = 'party';
const RESIDUAL = 'residual';

/** The column each table's rows hold their members in. A total holds none. */
const COLUMNS = {
    allocatedByProvider: PROVIDER,
    unallocatedByProvider: PROVIDER,
    allocatedByRecipient: RECIPIENT,
    usByRecipient: RECIPIENT,
    globalFundByRecipient: RECIPIENT,
    loans: PROVIDER,
    gf12250Total: null,
    gf12110Total: null,
    'gf-12250': RECIPIENT,
    'gf-12110': RECIPIENT,
} as const;

/** A table of sums (`aidTables`). */
export type AidKey = keyof typeof COLUMNS;

/** The reads of the Global Fund's multi-disease codes, and their tables by recipient. */
const GF_KEYS = ['gf-12250', 'gf-12110'] as const;

/** DFO's sums of the aid read by provider, recipient, type of finance and year. */
const BY_FINANCE = 'aid/by-finance';

/** The aid reads, keyed as in _data/refs.json: aid by provider and recipient, DFO's sums of it by
 *  type of finance, and the Global Fund's 12250 and 12110 by recipient. */
export const AID_READS = ['aid', BY_FINANCE, ...GF_KEYS] as const;

export type AidRead = (typeof AID_READS)[number];

/** One row of a read, as `Dataset.toRows()` gives it, or of a table. */
export type AidRow = Readonly<Record<string, unknown>>;

/** The names the page prints, by code: each provider's, and each recipient country's
 *  (`aidNames`). */
export type AidNames = {
    providers: Readonly<Record<string, string>>;
    recipients: Readonly<Record<string, string>>;
};

/** Why the rows gave no figures. */
export type AidRowsErrorCode =
    | 'aid_unreadable_row'
    | 'aid_repeated_row'
    | 'aid_wrong_unit'
    | 'aid_unknown_kind'
    | 'aid_sums_off_dfo'
    | 'aid_not_a_country'
    | 'aid_unnamed'
    | 'aid_unlabelled'
    | 'aid_two_labels'
    | 'aid_checks_failed';

/**
 * A rule the figures break:
 *
 * - `aid_year_without_money`: a provider key gives countries nothing in some year;
 * - `aid_share_below_lede`: the United States and the Global Fund give less than
 *   `ALMOST_ALL` of the last year's money to countries, which the lede says they give;
 * - `aid_gf_switch_moved`: 12110 leads before `GF_SWITCH_YEAR`, or 12250 from it, against
 *   How to interpret;
 * - `aid_no_other_providers`: no other provider gives $1m in the first or last year;
 * - `aid_countries_not_recipients`: the countries kept differ in number from the recipients;
 * - `aid_parties_not_countries`: DFO's recipient parties are not the aid read's recipient
 *   countries, as when a country recipient is marked residual and its money counted as
 *   unallocated.
 */
export type AidCheck =
    | 'aid_year_without_money'
    | 'aid_share_below_lede'
    | 'aid_gf_switch_moved'
    | 'aid_no_other_providers'
    | 'aid_countries_not_recipients'
    | 'aid_parties_not_countries';

/** The rows break what `aidNames`, `aidTables` or `aidFromRows` assumes, so the build stops. With
 *  the code `aid_checks_failed`, `checks` names each rule the figures break. */
export class AidRowsError extends Error {
    readonly code: AidRowsErrorCode;
    readonly checks: readonly AidCheck[];

    constructor(code: AidRowsErrorCode, message: string, checks: readonly AidCheck[] = []) {
        super(message);
        this.name = 'AidRowsError';
        this.code = code;
        this.checks = checks;
    }
}

const providerKey = (code: string): ProviderKey => {
    if (code === US) {
        return 'us';
    }

    return code === GLOBAL_FUND ? 'globalFund' : 'other';
};

/** Rounds to the dollar as Python's `round` does, with no negative zero. */
const dollars = (value: number) => pythonRound(value) + 0;

/** Orders strings by code point, as Python's `sorted` does. */
const byCodePoint = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

const yearOf = (key: AidKey | AidRead, period: unknown): number => {
    const year = Number(period);

    if (!Number.isInteger(year)) {
        throw new AidRowsError('aid_unreadable_row', `${key}: a row for ${String(period)}`);
    }

    return year;
};

const valueOf = (key: AidKey | AidRead, row: AidRow): number => {
    const { value } = row;

    if (typeof value !== 'number' || Number.isNaN(value)) {
        throw new AidRowsError('aid_unreadable_row', `${key}: a row with value ${String(value)}`);
    }

    return value;
};

/** A table's values by member and year. A total's member is "". */
const byCode = (key: AidKey, rows: readonly AidRow[]): Map<string, Map<number, number>> => {
    const column = COLUMNS[key];
    const found = new Map<string, Map<number, number>>();

    for (const row of rows) {
        const code = column === null ? '' : String(row[column]);
        const year = yearOf(key, row.time_period);
        const values = found.get(code) ?? new Map<number, number>();

        if (values.has(year)) {
            throw new AidRowsError(
                'aid_repeated_row',
                `${key}: more than one row for ${code} ${year}`,
            );
        }

        values.set(year, valueOf(key, row));
        found.set(code, values);
    }

    return found;
};

const checkUnits = (key: AidRead, rows: readonly AidRow[], priceBase: number) => {
    for (const row of rows) {
        const unit = unitOf(row);

        if (unit?.currency !== 'USD' || unit.prices !== 'constant' || unit.baseYear !== priceBase) {
            throw new AidRowsError(
                'aid_wrong_unit',
                `${key}: expected constant ${priceBase} US dollars, read ${String(row.unit)}, ${String(row.unit_label)}`,
            );
        }
    }
};

/** The rows of a read that hold a figure, one per provider, recipient, year and `part`: the
 *  statistical variable, or the type of finance in DFO's sums by it.
 *  @throws {AidRowsError} When a row states no `part`, or two hold a figure for the same one. */
const figuresOf = (
    key: AidRead,
    rows: readonly AidRow[],
    part: typeof VARIABLE | typeof FINANCE,
): AidRow[] => {
    const held = rows.filter(({ value }) => value !== null && !Number.isNaN(value));
    const seen = new Set<string>();

    for (const row of held) {
        if (typeof row[part] !== 'string' || row[part] === '') {
            throw new AidRowsError('aid_unreadable_row', `${key}: a row without a ${part}`);
        }

        const cell = `${String(row[PROVIDER])} ${String(row[RECIPIENT])} ${yearOf(key, row.time_period)} ${row[part]}`;

        if (seen.has(cell)) {
            throw new AidRowsError('aid_repeated_row', `${key}: more than one row for ${cell}`);
        }

        seen.add(cell);
    }

    return held;
};

/** `rows` split into money for countries, whose recipient DFO marks a party, and for regions or no
 *  country, which it marks residual.
 *  @throws {AidRowsError} When DFO marks a recipient as anything else, or states no kind. */
const byKind = (
    key: AidRead,
    rows: readonly AidRow[],
): { allocated: AidRow[]; unallocated: AidRow[] } => {
    const unknown = rows.find(
        (row) => row[RECIPIENT_KIND] !== PARTY && row[RECIPIENT_KIND] !== RESIDUAL,
    );

    if (unknown !== undefined) {
        throw new AidRowsError(
            'aid_unknown_kind',
            `${key}: ${String(unknown[RECIPIENT])} is a recipient of kind ${String(unknown[RECIPIENT_KIND])}`,
        );
    }

    return {
        allocated: rows.filter((row) => row[RECIPIENT_KIND] === PARTY),
        unallocated: rows.filter((row) => row[RECIPIENT_KIND] === RESIDUAL),
    };
};

/** `rows` summed by the member in `column`, or into one member for null, and by year, or over
 *  every year for the loans. */
const summed = (
    key: AidRead,
    rows: readonly AidRow[],
    column: typeof PROVIDER | typeof RECIPIENT | null,
    byYear = true,
): AidRow[] => {
    const cells = new Map<string, Record<string, unknown> & { value: number }>();

    for (const row of rows) {
        const member = column === null ? {} : { [column]: row[column] };
        const period = byYear ? { time_period: row.time_period } : {};
        const cell = JSON.stringify([member, period]);
        const { value } = cells.get(cell) ?? { value: 0 };

        cells.set(cell, { ...member, ...period, value: value + valueOf(key, row) });
    }

    return [...cells.values()];
};

/** How far, in dollars, a year's sum of the page's may lie from DFO's of the same rows. Neither
 *  side rounds a row. DFO's sums are correctly rounded doubles, and the page's drift by at most
 *  2^-53 of the running sum at each addition: under 0.006 dollars for 5,000 rows that reach 10
 *  billion dollars, more than any provider's or recipient's year of HIV aid. */
const SUM_TOLERANCE = 0.01;

/** Each year's sum by provider and kind of recipient, and by recipient. */
const yearSums = (key: AidRead, rows: readonly AidRow[]): Map<string, number> => {
    const sums = new Map<string, number>();

    for (const row of rows) {
        const value = valueOf(key, row);

        for (const cell of [
            `${PROVIDER} ${String(row[PROVIDER])} to ${String(row[RECIPIENT_KIND])}`,
            `${RECIPIENT} ${String(row[RECIPIENT])}`,
        ]) {
            const name = `${cell} in ${yearOf(key, row.time_period)}`;

            sums.set(name, (sums.get(name) ?? 0) + value);
        }
    }

    return sums;
};

/**
 * Checks the page's reading of the aid rows against DFO's sums of the same dataset version by type
 * of finance: each provider's money to countries and to regions, and each recipient's, by year.
 *
 * @throws {AidRowsError} `aid_sums_off_dfo` when two sums differ by more than `SUM_TOLERANCE`, as
 *   when a row is missing or counted twice.
 */
const checkAgainstDfo = (aid: readonly AidRow[], byFinance: readonly AidRow[]) => {
    const [page, dfo] = [yearSums('aid', aid), yearSums(BY_FINANCE, byFinance)];
    const off = [...new Set([...page.keys(), ...dfo.keys()])].filter(
        (name) => Math.abs((page.get(name) ?? 0) - (dfo.get(name) ?? 0)) > SUM_TOLERANCE,
    );

    if (off.length > 0) {
        throw new AidRowsError(
            'aid_sums_off_dfo',
            `${off.length} sums differ from DFO's, the first ${off[0]}: ${page.get(off[0]!) ?? 0} against ${dfo.get(off[0]!) ?? 0}`,
        );
    }
};

/** The ODA loans of DFO's sums by type of finance.
 *  @throws {AidRowsError} When a row's type of finance is no CRS code. */
const loanRows = (rows: readonly AidRow[]): AidRow[] => {
    const other = rows.find((row) => !String(row[FINANCE]).startsWith(FINANCE_CODE));

    if (other !== undefined) {
        throw new AidRowsError(
            'aid_unreadable_row',
            `${BY_FINANCE}: ${String(other[FINANCE])} is not a CRS type of finance`,
        );
    }

    return rows.filter((row) => row[FINANCE] === LOANS);
};

/**
 * The page's tables, summed from its aid reads: totals by provider for countries and for regions
 * or no country, totals by recipient country for all providers, the United States and the Global
 * Fund, each lender's ODA loans to countries over the reads' whole window, and the Global Fund's
 * 12250 and 12110, in total to countries and by recipient.
 *
 * @throws {AidRowsError} A row in another unit (`aid_wrong_unit`), a second row for a provider,
 *   recipient, year and variable (`aid_repeated_row`), a row it cannot read
 *   (`aid_unreadable_row`), a recipient that is neither a party nor residual (`aid_unknown_kind`),
 *   or sums other than DFO's (`aid_sums_off_dfo`).
 */
export const aidTables = (
    reads: Record<AidRead, readonly AidRow[]>,
    { priceBase }: { priceBase: number },
): Record<AidKey, AidRow[]> => {
    const read = (key: AidRead) => {
        checkUnits(key, reads[key], priceBase);

        const rows = figuresOf(key, reads[key], key === BY_FINANCE ? FINANCE : VARIABLE);

        return { rows, ...byKind(key, rows) };
    };
    const [aid, byFinance] = [read('aid'), read(BY_FINANCE)];
    const [early, late] = [read('gf-12250'), read('gf-12110')];
    const from = (code: string) => aid.allocated.filter((row) => row[PROVIDER] === code);

    checkAgainstDfo(aid.rows, byFinance.rows);

    return {
        allocatedByProvider: summed('aid', aid.allocated, PROVIDER),
        unallocatedByProvider: summed('aid', aid.unallocated, PROVIDER),
        allocatedByRecipient: summed('aid', aid.allocated, RECIPIENT),
        usByRecipient: summed('aid', from(US), RECIPIENT),
        globalFundByRecipient: summed('aid', from(GLOBAL_FUND), RECIPIENT),
        loans: summed(BY_FINANCE, loanRows(byFinance.allocated), PROVIDER, false),
        gf12250Total: summed('gf-12250', early.allocated, null),
        gf12110Total: summed('gf-12110', late.allocated, null),
        'gf-12250': summed('gf-12250', early.rows, RECIPIENT),
        'gf-12110': summed('gf-12110', late.rows, RECIPIENT),
    };
};

const nameOf = (names: Readonly<Record<string, string>>, code: string): string => {
    const name = names[code];

    if (name === undefined) {
        throw new AidRowsError('aid_unnamed', `the aid read names no ${code}`);
    }

    return name;
};

const at = (by: Map<string, Map<number, number>>, code: string, year: number) =>
    by.get(code)?.get(year) ?? 0;

const sortedCodes = (by: Map<string, unknown>) => [...by.keys()].sort(byCodePoint);

/** Money by provider key and year, summed over each key's providers in code order. */
const keyed = (by: Map<string, Map<number, number>>, years: readonly number[]): ProviderSeries => {
    const codes = sortedCodes(by);
    const series = (key: ProviderKey) =>
        years.map((year) =>
            dollars(
                codes
                    .filter((code) => providerKey(code) === key)
                    .reduce((sum, code) => sum + at(by, code, year), 0),
            ),
        );

    return { us: series('us'), globalFund: series('globalFund'), other: series('other') };
};

const otherProviders = (
    allocated: Map<string, Map<number, number>>,
    names: Readonly<Record<string, string>>,
    years: readonly number[],
): OtherProvider[] => {
    const [firstYear, lastYear] = [years[0]!, years.at(-1)!];
    const found: OtherProvider[] = [];

    for (const code of allocated.keys()) {
        const first = dollars(at(allocated, code, firstYear));
        const last = dollars(at(allocated, code, lastYear));

        if (providerKey(code) === 'other' && Math.max(first, last) >= MIN_AID) {
            found.push({ name: nameOf(names, code), first, last });
        }
    }

    return found.sort((a, b) => byCodePoint(a.name, b.name)).sort((a, b) => b.first - a.first);
};

const loans = (
    rows: readonly AidRow[],
    names: Readonly<Record<string, string>>,
): { total: number; lenders: Lender[] } => {
    const lenders = rows
        .map((row) => ({
            name: nameOf(names, String(row[PROVIDER])),
            value: valueOf('loans', row),
        }))
        .sort((a, b) => b.value - a.value || byCodePoint(a.name, b.name));

    if (new Set(lenders.map(({ name }) => name)).size !== lenders.length) {
        throw new AidRowsError('aid_repeated_row', 'loans: more than one row for a lender');
    }

    return {
        total: dollars(lenders.reduce((sum, { value }) => sum + value, 0)),
        lenders: lenders.map(({ name, value }) => ({ name, value: dollars(value) })),
    };
};

const same = (a: ReadonlySet<string>, b: ReadonlySet<string>) =>
    a.size === b.size && [...a].every((code) => b.has(code));

/** Each rule of `AidCheck` that `data` breaks; empty when all hold. */
const aidProblems = (
    data: HivData,
    {
        parties,
        countries,
        early,
        late,
    }: {
        parties: ReadonlySet<string>;
        countries: ReadonlySet<string>;
        early: Map<number, number>;
        late: Map<number, number>;
    },
): AidCheck[] => {
    const { allocated } = data;
    const last = (key: ProviderKey) => allocated[key].at(-1)!;
    const total = PROVIDER_KEYS.reduce((sum, key) => sum + last(key), 0);
    const share = (last('us') + last('globalFund')) / total;
    const problems: [AidCheck, boolean][] = [
        [
            'aid_year_without_money',
            PROVIDER_KEYS.some((key) => allocated[key].some((value) => value <= 0)),
        ],
        // A total of zero gives no share, which fails too.
        ['aid_share_below_lede', !(share >= ALMOST_ALL)],
        [
            'aid_gf_switch_moved',
            data.years.some((year) => {
                const [twelve250, twelve110] = [early.get(year) ?? 0, late.get(year) ?? 0];

                return year < GF_SWITCH_YEAR ? twelve250 < twelve110 : twelve110 < twelve250;
            }),
        ],
        ['aid_no_other_providers', data.otherProviders.length === 0],
        ['aid_countries_not_recipients', data.countries.length !== data.recipients],
        ['aid_parties_not_countries', !same(parties, countries)],
    ];

    return problems.filter(([, broken]) => broken).map(([check]) => check);
};

/** Each code of `column` in the aid read's rows with its label, refusing a code whose label
 *  is missing, where `labelled` says it needs one, or that has two labels. */
const labelsOf = (
    rows: readonly AidRow[],
    column: typeof PROVIDER | typeof RECIPIENT,
    labelled: (code: string) => boolean,
): Map<string, string> => {
    const found = new Map<string, string>();

    for (const row of rows) {
        const code = row[column];

        if (code === null || code === undefined) {
            continue;
        }

        const label = row[`${column}_label`];

        if (typeof label !== 'string' || label === '') {
            if (labelled(String(code))) {
                throw new AidRowsError('aid_unlabelled', `${column} ${String(code)} has no label`);
            }

            continue;
        }

        const held = found.get(String(code));

        if (held !== undefined && held !== label) {
            throw new AidRowsError(
                'aid_two_labels',
                `${column} ${String(code)} has two labels, ${held} and ${label}`,
            );
        }

        found.set(String(code), label);
    }

    return found;
};

/**
 * The names the page prints, from the rows of the aid read: each provider's label, and each
 * recipient country's label or its name in `NAME_OVERRIDES`. Regions and other recipients that
 * are not countries are left out. Codes come in code-point order.
 *
 * @throws {AidRowsError} A provider or recipient country without a label (`aid_unlabelled`),
 *   or a code with two labels (`aid_two_labels`).
 */
export const aidNames = (rows: readonly AidRow[]): AidNames => {
    const isCountry = (code: string) => code.startsWith(COUNTRY);
    const sorted = (labels: Map<string, string>) =>
        [...labels].sort(([a], [b]) => byCodePoint(a, b));

    return {
        providers: Object.fromEntries(sorted(labelsOf(rows, PROVIDER, () => true))),
        recipients: Object.fromEntries(
            sorted(labelsOf(rows, RECIPIENT, isCountry))
                .filter(([code]) => isCountry(code))
                .map(([code, label]) => [
                    code,
                    NAME_OVERRIDES[code.slice(COUNTRY.length)] ?? label,
                ]),
        ),
    };
};

/**
 * The aid figures from the page's tables (`aidTables`), whose money is in constant US dollars of
 * `priceBase`. Each provider counts as the United States, the Global Fund or other by its code. A
 * country is kept when its last-year aid rounds above zero. Countries come in descending order of
 * last-year aid, a tie in code order. The figures must pass every `AidCheck`.
 *
 * @throws {AidRowsError} A second row for a member and year, a row it cannot read, a recipient
 *   that is not a country, a printed name `names` lacks, or figures that break a check
 *   (`aid_checks_failed`, naming each in `checks`).
 */
export const aidFromRows = (
    rows: Record<AidKey, readonly AidRow[]>,
    { years, priceBase, names }: { years: readonly number[]; priceBase: number; names: AidNames },
): HivData => {
    const lastYear = years.at(-1);

    if (lastYear === undefined) {
        throw new Error('no years');
    }

    const allocated = byCode('allocatedByProvider', rows.allocatedByProvider);
    const totals = byCode('allocatedByRecipient', rows.allocatedByRecipient);
    const us = byCode('usByRecipient', rows.usByRecipient);
    const globalFund = byCode('globalFundByRecipient', rows.globalFundByRecipient);
    const multi = new Map<string, Map<number, number>>();

    for (const key of GF_KEYS) {
        for (const [code, values] of byCode(key, rows[key])) {
            if (!code.startsWith(COUNTRY)) {
                continue;
            }

            const summed = multi.get(code) ?? new Map<number, number>();

            for (const [year, value] of values) {
                summed.set(year, (summed.get(year) ?? 0) + value);
            }

            multi.set(code, summed);
        }
    }

    const countries = sortedCodes(totals).flatMap((code) => {
        if (!code.startsWith(COUNTRY)) {
            throw new AidRowsError(
                'aid_not_a_country',
                `allocatedByRecipient holds ${code}, which is not a country`,
            );
        }

        const aid: ProviderSeries = {
            us: years.map((year) => dollars(at(us, code, year))),
            globalFund: years.map((year) => dollars(at(globalFund, code, year))),
            other: years.map((year) =>
                dollars(at(totals, code, year) - at(us, code, year) - at(globalFund, code, year)),
            ),
        };

        if (PROVIDER_KEYS.reduce((sum, key) => sum + aid[key].at(-1)!, 0) <= 0) {
            return [];
        }

        return [
            {
                iso3: code.slice(COUNTRY.length),
                name: nameOf(names.recipients, code),
                aid,
                globalFundMulti: years.map((year) => dollars(at(multi, code, year))),
            },
        ];
    });
    const lastAid = (country: (typeof countries)[number]) =>
        PROVIDER_KEYS.reduce((sum, key) => sum + country.aid[key].at(-1)!, 0);
    const [early, late] = [
        byCode('gf12250Total', rows.gf12250Total),
        byCode('gf12110Total', rows.gf12110Total),
    ];

    const data: HivData = {
        years: [...years],
        priceBase,
        allocated: keyed(allocated, years),
        unallocated: keyed(byCode('unallocatedByProvider', rows.unallocatedByProvider), years),
        globalFundMulti: years.map((year) => dollars(at(early, '', year) + at(late, '', year))),
        otherProviders: otherProviders(allocated, names.providers, years),
        loans: loans(rows.loans, names.providers),
        recipients: [...totals.values()].filter((values) => dollars(values.get(lastYear) ?? 0) > 0)
            .length,
        countries: countries.sort((a, b) => lastAid(b) - lastAid(a)),
    };
    const broken = aidProblems(data, {
        parties: new Set(totals.keys()),
        countries: new Set(Object.keys(names.recipients)),
        early: early.get('') ?? new Map(),
        late: late.get('') ?? new Map(),
    });

    if (broken.length > 0) {
        throw new AidRowsError(
            'aid_checks_failed',
            `The figures break the page's checks: ${broken.join(', ')}`,
            broken,
        );
    }

    return data;
};
