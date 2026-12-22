/**
 * The budgets the share and Library reads of dfo-apis, and the Library
 * lookups of a share's pages, run under. Pure, so `node --test` loads it.
 */

// How long a cached card load or share read lives, in seconds, and the public
// `Cache-Control` max-age of the Library page's image, CSV and embed answers.
export const REVALIDATE_SECONDS = 300;

// The oldest a cached card may be, in milliseconds from the read that filled
// its entry, to be drawn when dfo-apis gives no verdict on it. A page in use
// refills an entry every `REVALIDATE_SECONDS`.
export const UNCONFIRMED_CARD_MAX_AGE_MS = 60 * 60_000;

// The part of a batch's deadline in which its cached cards wait for
// dfo-apis to confirm them, which leaves the rest to draw them unconfirmed.
export const CONFIRM_SHARE = 2 / 3;

// The oldest a share's cached cards may be, in milliseconds, before a read
// uses them. Background refreshes that keep failing leave an entry in place,
// so past this age the share is read again before its cards are used.
export const SHARE_CARDS_MAX_AGE_MS = 60 * 60_000;

// How many slot or component reads one batch has in flight at once: the
// dfo-apis default for `PRESENTATION_COMPONENTS_MAX_CONCURRENCY`.
export const READ_CONCURRENCY = 4;

// The longest one shared read of a slot's card runs (`sharedRead` in
// cardLoad.ts), whoever waits on it: the longest budget any caller gives a
// card read, the embed text's fill (embedFallback.ts). Each caller stops
// waiting at its own deadline, and the read runs on for the others.
export const CARD_READ_DEADLINE_MS = 15_000;

// One export call: dfo-apis stops a component route at 30 seconds.
export const EXPORT_DEADLINE_MS = 35_000;

// One call to a dfo-apis share route (create, read, snapshot, take-down, slot
// read): the Presentation routes stop at 30 seconds
// (`PRESENTATION_COMPONENTS_TIMEOUT_SECONDS`).
export const SHARE_CALL_DEADLINE_MS = 35_000;

// The longest a streamed export may run from the first read of its body,
// however steadily the body comes.
export const STREAM_CEILING_MS = 10 * 60_000;

// The longest a share's page, embed or CSV waits for the Library lookup of
// its citable address (`citableAddressOf`) before it cites the share's own
// page: the lookup pool's 1 s wait for a connection and 500 ms query bound.
export const CITE_LOOKUP_DEADLINE_MS = 1_500;
