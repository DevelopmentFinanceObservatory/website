/** "USDollar" → "US Dollar". Text already spaced passes through unchanged. */
export const spaceCamel = (raw: string): string =>
    raw.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2');
