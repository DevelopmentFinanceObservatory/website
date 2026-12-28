// The unit a row of a DFO version is in, from its `unit` and `unit_label` columns. A figure DFO
// converted carries the unit as JSON, such as {"base_year":2024,"currency":"EUR","prices":"constant"}.
// A figure as the source published it carries the currency's node, such as USD, and its label
// states the prices, such as "Current US dollars" or "Constant 2023 US dollars".
/** A currency at current prices, or at the constant prices of a base year. */
export type RowUnit = {
    currency: string;
    prices: 'current' | 'constant';
    /** the base year of constant prices, null at current prices */
    baseYear: number | null;
};

const LABEL = /^(?:(Current)|Constant (\d{4})) /;

/** The unit of `row`, or null when it is in no currency or states no prices. */
export const unitOf = ({
    unit,
    unit_label: label,
}: Readonly<Record<string, unknown>>): RowUnit | null => {
    if (typeof unit !== 'string') {
        return null;
    }

    if (!unit.startsWith('{')) {
        const [, current, year] = LABEL.exec(String(label)) ?? [];

        if (current === undefined && year === undefined) {
            return null;
        }

        return year === undefined
            ? { currency: unit, prices: 'current', baseYear: null }
            : { currency: unit, prices: 'constant', baseYear: Number(year) };
    }

    // DFO writes the cell as one JSON object.
    const { currency, prices, base_year: year } = JSON.parse(unit) as Record<string, unknown>;

    return typeof currency === 'string' && (prices === 'current' || prices === 'constant')
        ? { currency, prices, baseYear: typeof year === 'number' ? year : null }
        : null;
};
