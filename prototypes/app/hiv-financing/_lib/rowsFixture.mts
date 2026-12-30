// Rows shared by the aid and figures tests, in the columns DFO's versions carry: two recipient
// countries over YEARS, Kenya and Côte d'Ivoire (whose label NAME_OVERRIDES replaces), with
// United States, Global Fund and United Kingdom aid, one ODA lender, and money for a region. As in
// a DFO version, a cell has a row for each statistical variable: the lender gives Kenya a grant
// and a loan, and the United States and the Global Fund give in two modalities. They pass every
// AidCheck, and AID_DATA is what `aidFromRows` gives for them. Money is in constant 2024 US
// dollars.
import type { HivData, ProviderSeries } from '../_data/types.ts';

import { type AidKey, type AidRead, type AidRow, aidTables, PRICE_BASE, YEARS } from './aid.ts';

const UNIT = JSON.stringify({ base_year: PRICE_BASE, currency: 'USD', prices: 'constant' });
const US = 'country/USA';
const GF = 'GlobalFund';
const GBR = 'country/GBR';
const IDA = 'InternationalDevelopmentAssociation';
const KEN = 'country/KEN';
const CIV = 'country/CIV';
const REGION = 'DACAfricaUnallocated';
/** The Global Fund recorded its multi-disease grants under 12250 before this year. */
const SWITCH = 2020;

const LABELS: Record<string, string> = {
    [US]: 'United States',
    [GF]: 'Global Fund',
    [GBR]: 'United Kingdom',
    [IDA]: 'International Development Association',
    [KEN]: 'Kenya',
    [CIV]: "Cote d'Ivoire",
    [REGION]: 'Africa, regional',
};

const every = (value: number) => YEARS.map(() => value);
const split = (before: number, from: number) =>
    YEARS.map((year) => (year < SWITCH ? before : from));

const GRANT = 'CRSTypeOfFinance110';
const LOAN = 'CRSTypeOfFinance421';
const [PROJECT, CORE] = ['CRSCooperationModalityC01', 'CRSCooperationModalityB03'];

type Flow = [
    provider: string,
    recipient: string,
    values: (number | null)[],
    finance?: string,
    modality?: string,
];

/** A read's rows of one CRS purpose, one per provider, recipient, variable and year. */
const readRows = (purpose: number, flows: Flow[]): AidRow[] =>
    flows.flatMap(([provider, recipient, values, finance = GRANT, modality = PROJECT]) =>
        YEARS.map((year, index) => ({
            stat_var: `Amount_FinancialFlow_Gross_Disbursement_CRSTypeOfFlow10_${finance}_${modality}_CRSPurposeCode${purpose}_Nominal`,
            financingProvider: provider,
            financingProvider_label: LABELS[provider],
            financingProvider_party_kind: 'party',
            financingRecipient: recipient,
            financingRecipient_label: LABELS[recipient],
            financingRecipient_party_kind: recipient === REGION ? 'residual' : 'party',
            time_period: String(year),
            value: values[index],
            unit: UNIT,
            unit_label: `Constant ${PRICE_BASE} US dollars`,
            measurementMethod: null,
            provenance: 'provenance/OECDCreditorReportingSystem',
            status: null,
        })),
    );

/** The rows of `aid/by-finance`, as DFO sums those of the aid read: one per provider, recipient,
 *  type of finance and year. */
export const byFinance = (aid: readonly AidRow[]): AidRow[] => {
    const sums = new Map<string, Record<string, unknown> & { value: number }>();

    for (const { stat_var, value, ...cell } of aid) {
        if (value === null) {
            continue;
        }

        const row = {
            ...cell,
            stat_var_crsTypeOfFinance: /CRSTypeOfFinance\d+/.exec(String(stat_var))?.[0],
        };
        const key = JSON.stringify(row);

        sums.set(key, { ...row, value: (sums.get(key)?.value ?? 0) + Number(value) });
    }

    return [...sums.values()];
};

/** The aid read's rows. */
export const AID_READ_ROWS: AidRow[] = readRows(13040, [
    [US, KEN, every(45e6)],
    [US, KEN, every(15e6), GRANT, CORE],
    [GF, KEN, every(30e6)],
    [GBR, KEN, every(3e6)],
    [IDA, KEN, every(0.1e6)],
    [IDA, KEN, every(0.3e6), LOAN],
    [US, CIV, every(20e6)],
    [GF, CIV, every(25e6)],
    [GBR, CIV, YEARS.map(() => null)],
    [US, REGION, every(5e6)],
    [GBR, REGION, every(1e6)],
    [IDA, REGION, every(0.1e6), LOAN],
]);

/** The rows of each aid read. */
export const aidReads = (): Record<AidRead, AidRow[]> => ({
    aid: [...AID_READ_ROWS],
    'aid/by-finance': byFinance(AID_READ_ROWS),
    'gf-12250': readRows(12250, [
        [GF, KEN, split(25e6, 0.6e6)],
        [GF, KEN, split(15e6, 0.4e6), GRANT, CORE],
        [GF, REGION, every(5e6)],
    ]),
    'gf-12110': readRows(12110, [
        [GF, KEN, split(1.5e6, 20e6)],
        [GF, KEN, split(0.5e6, 10e6), GRANT, CORE],
    ]),
});

/** The page's tables of those reads. */
export const aidRows = (): Record<AidKey, AidRow[]> =>
    aidTables(aidReads(), { priceBase: PRICE_BASE });

const series = (us: number[], globalFund: number[], other: number[]): ProviderSeries => ({
    us,
    globalFund,
    other,
});

/** What `aidFromRows` gives for `aidRows()` with the names `aidNames` gives for
 *  AID_READ_ROWS. */
export const AID_DATA: HivData = {
    years: [...YEARS],
    priceBase: PRICE_BASE,
    allocated: series(every(80e6), every(55e6), every(3.4e6)),
    unallocated: series(every(5e6), every(0), every(1.1e6)),
    globalFundMulti: split(42e6, 31e6),
    otherProviders: [{ name: 'United Kingdom', first: 3e6, last: 3e6 }],
    loans: { total: 3e6, lenders: [{ name: 'International Development Association', value: 3e6 }] },
    recipients: 2,
    countries: [
        {
            iso3: 'KEN',
            name: 'Kenya',
            aid: series(every(60e6), every(30e6), every(3.4e6)),
            globalFundMulti: split(42e6, 31e6),
        },
        {
            iso3: 'CIV',
            name: "Côte d'Ivoire",
            aid: series(every(20e6), every(25e6), every(0)),
            globalFundMulti: every(0),
        },
    ],
};
