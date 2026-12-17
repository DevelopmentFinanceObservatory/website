/**
 * V2_STUDIO_SEED_ENABLED lets the v2 search page hand a question to Studio:
 * the automatic move, the route's offer and the Studio buttons. Studio reads
 * the v2 seed only once the Studio revision that serves it is live, so the
 * handoff stays off until then; with it off the page offers no handoff and
 * asks route 4 without the Studio route. Exactly `true` turns it on; unset,
 * empty or any other value keeps it off. Read per request.
 */
export const studioSeedEnabled = (): boolean => process.env.V2_STUDIO_SEED_ENABLED === 'true';
