/**
 * The budgets the share and Library reads of dfo-apis run under. Pure, so
 * `node --test` loads it.
 */

// How long a cached card load or share read lives, in seconds.
export const REVALIDATE_SECONDS = 300;

// How many slot or component reads one batch has in flight at once: the
// dfo-apis default for `PRESENTATION_COMPONENTS_MAX_CONCURRENCY`.
export const READ_CONCURRENCY = 4;

// One export call: dfo-apis stops a component route at 30 seconds.
export const EXPORT_DEADLINE_MS = 35_000;

// The longest a streamed export may run from the first read of its body,
// however steadily the body comes.
export const STREAM_CEILING_MS = 10 * 60_000;
