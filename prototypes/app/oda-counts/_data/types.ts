// The shape of what the build reads from DFO (_lib/build.ts): the figures, the definitions and
// the reader's currency offer, read by _lib and the page's components. Both import it with
// `import type`, so it never reaches the bundle.
/** The OECD counts of a donor's ODA the page sets side by side. */
export type CountKey = 'gross' | 'grantEquivalent' | 'net' | 'commitments' | 'headline';

/** Series that say what is inside the counts. */
export type ScopeKey = 'bilateral' | 'multilateral' | 'refugeeCosts' | 'grossNonGrants';

export type SeriesKey = CountKey | ScopeKey;

export type Prices = 'current' | 'constant';

/** One value per year of `CountsData.years`, null where the OECD publishes none. */
export type ByYear = (number | null)[];

export type Donor = {
    /** the DFO provider id, such as `country/FRA` or `DACCountriesTotal` */
    id: string;
    name: string;
    /** a DAC group total, such as DAC countries, covering several donors */
    isGroup: boolean;
    /**
     * Each series in millions of US dollars, at current prices and at constant
     * prices of `CountsData.baseYear`. `headline` is net disbursements to 2017 and
     * grant equivalents from 2018. `bilateral`, `multilateral` and `grossNonGrants`
     * are gross disbursements; `refugeeCosts` is on the headline basis. A group total
     * is null in a year it would sum only some members.
     */
    series: Record<SeriesKey, Record<Prices, ByYear>>;
    /** OECD headline ODA as a percentage of gross national income */
    odaGni: ByYear;
};

export type CountsData = {
    years: number[];
    /** the year constant prices are expressed in */
    baseYear: number;
    /** countries by name, then group totals by name */
    donors: Donor[];
};

/** A graph node's definition, or one written for the page where the graph has none. */
export type Definition = {
    id: string;
    label: string;
    description: string;
    /** `graph` for a DFO graph node, `oecd` for the OECD's own wording, quoted from `url` */
    source: 'graph' | 'oecd';
    url?: string;
};

/** A monetary series and the dataset of its figures at current prices, which an edit converts. */
export type LiveSeries = { key: SeriesKey; dataset: `spec_${string}` };

/** A first and a last year. */
export type Years = { from: number; to: number };

/** A currency DFO converts every monetary series to. */
export type OfferedCurrency = {
    code: string;
    /** the plural noun DFO names it by, such as euros */
    noun: string;
    /** whether it converts at current prices */
    current: boolean;
    /** the run of base years it converts at constant prices of, or null when it does not */
    baseYears: { min: number; max: number } | null;
    /** the years a series is cut to at a price basis, for a series with a year that has no
     *  exchange rate */
    windows: Record<Prices, Partial<Record<SeriesKey, Years>>>;
};

/** The currencies and base years DFO converts every monetary series to. */
export type Offer = { currencies: OfferedCurrency[] };

export type LiveData = { series: LiveSeries[]; offer: Offer };
