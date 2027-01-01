/** The dfo-apis origin. It has no default, so a deploy without `SEARCH_API_BASE` fails instead of
 *  quietly reaching another environment's API. Read at call time, so `next build` needs no value.
 */
export const searchApiBase = (env: Record<string, string | undefined> = process.env): string => {
    const base = env.SEARCH_API_BASE?.trim();

    if (!base) {
        throw new Error('missing required environment variable SEARCH_API_BASE');
    }

    return base;
};
