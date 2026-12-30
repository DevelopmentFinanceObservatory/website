export type SearchShareMode = 'live' | 'snapshot';

/**
 * The most parts one search share holds. Matches Search's `SEARCH_MAX_PARTS`,
 * the most parts a result carries, so a larger request cannot have come from
 * the page.
 */
export const SEARCH_SHARE_MAX_PARTS = 6;
