/** Unless `verbatim`, a value a spreadsheet would run as a formula gains a leading `'`. */
const csvField = (raw: string, verbatim: boolean): string => {
    const value = !verbatim && /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
    return /[",\r\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value;
};

/**
 * RFC 4180. `verbatim` turns off the guard against formula injection, for files a program reads.
 */
export const toCsv = (
    rows: readonly (readonly string[])[],
    { verbatim = false }: { readonly verbatim?: boolean } = {},
): string => rows.map((row) => row.map((cell) => csvField(cell, verbatim)).join(',')).join('\r\n');

/** Ends `-partial.csv` for a list that leaves out entries the graph has. */
export const csvFileName = (label: string, { partial = false } = {}): string => {
    const stem = label
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '');
    return `${stem || 'sheet'}${partial ? '-partial' : ''}.csv`;
};
