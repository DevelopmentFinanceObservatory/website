/** The budgets of the share and Library reads. Pure, so `node --test` loads it. */

// The life of a cached card load or share read, and the public `Cache-Control` max-age of the
// Library page's image, CSV and embed answers.
export const REVALIDATE_SECONDS = 300;

// The oldest a cached card may be, from the read that filled its entry, to be drawn when dfo-apis
// gives no verdict on it.
export const UNCONFIRMED_CARD_MAX_AGE_MS = 60 * 60_000;

// The part of a batch's deadline in which cached cards wait for dfo-apis to confirm them, which
// leaves the rest to draw them unconfirmed.
export const CONFIRM_SHARE = 2 / 3;

// Background refreshes that keep failing leave an entry in place, so past this age the share is
// read again before its cards are used.
export const SHARE_CARDS_MAX_AGE_MS = 60 * 60_000;

// The dfo-apis default for `PRESENTATION_COMPONENTS_MAX_CONCURRENCY`.
export const READ_CONCURRENCY = 4;

// The longest one shared read of a slot's card runs: the longest budget any caller gives it, which
// is the embed text's fill (embedFallback.ts).
export const CARD_READ_DEADLINE_MS = 15_000;

// dfo-apis stops a component route at 30 seconds.
export const EXPORT_DEADLINE_MS = 35_000;

// dfo-apis stops its Presentation routes at 30 seconds (`PRESENTATION_COMPONENTS_TIMEOUT_SECONDS`).
export const SHARE_CALL_DEADLINE_MS = 35_000;

// The longest a streamed export may run from the first read of its body, however steadily the body
// comes.
export const STREAM_CEILING_MS = 10 * 60_000;

// The lookup pool's 1 s wait for a connection and 500 ms query bound. Past it, a share cites its
// own page.
export const CITE_LOOKUP_DEADLINE_MS = 1_500;
