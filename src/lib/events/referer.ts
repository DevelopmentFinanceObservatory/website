/**
 * The Referer's path and query can have personal data, so only the bare hostname leaves here. Null
 * when the referrer policy strips it.
 */
export const refererHost = (referer: string | null): string | null =>
    URL.parse(referer ?? '')?.hostname || null;
