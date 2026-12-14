/**
 * The web origins a publishable key (`dfo_p_`, src/lib/auth/keyTag) is
 * honoured from, as its owner lists them. Each is a scheme, a host and an
 * optional port, the form a browser sends in its `Origin` header:
 *
 *   - `https://` only, except `http://localhost` and `http://127.0.0.1`, on
 *     any port, for local development
 *   - no path (one trailing `/` is dropped), query, fragment, credentials or
 *     wildcard
 *   - the host lower-cased and an international name in punycode, and a
 *     default port dropped, so the stored form equals what a browser sends
 *
 * A list holds 1 to MAX_ORIGINS origins with no two the same once
 * normalised, and no entry longer than MAX_ORIGIN_LENGTH characters. No Next.js imports, so `node --test` can load it.
 */

/** The most origins one key may list. */
export const MAX_ORIGINS = 20;

/** The longest entry read, in characters; a longer one is refused unparsed. */
export const MAX_ORIGIN_LENGTH = 300;

/** Why a list of origins was refused; `origin` is the entry at fault, as given. */
export type OriginsError =
    | { error: 'not_a_list' }
    | { error: 'empty' }
    | { error: 'too_many'; max: number }
    | { error: 'invalid'; origin: string }
    | { error: 'duplicate'; origin: string };

export type OriginsResult = { ok: true; origins: string[] } | ({ ok: false } & OriginsError);

// The whole shape before the URL parser sees it, which would otherwise mend
// whitespace, backslashes and a missing slash, and accept credentials.
const SHAPE = /^https?:\/\/[^\s/\\?#@*]+\/?$/i;
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1']);

/**
 * `value` as a browser would send it in `Origin` (`https://example.org`,
 * `http://localhost:3000`), or undefined when it is not an origin a key may
 * list.
 */
export const normaliseOrigin = (value: string): string | undefined => {
    if (value.length > MAX_ORIGIN_LENGTH) {
        return undefined;
    }

    const trimmed = value.trim();

    if (!SHAPE.test(trimmed)) {
        return undefined;
    }

    let url: URL;

    try {
        url = new URL(trimmed);
    } catch {
        return undefined;
    }

    if (url.protocol !== 'https:' && !LOCAL_HOSTS.has(url.hostname)) {
        return undefined;
    }

    return url.origin;
};

/** The normalised origins in `input`, a list as a request body carries it. */
export const parseOrigins = (input: unknown): OriginsResult => {
    if (!Array.isArray(input)) {
        return { ok: false, error: 'not_a_list' };
    }

    if (input.length === 0) {
        return { ok: false, error: 'empty' };
    }

    if (input.length > MAX_ORIGINS) {
        return { ok: false, error: 'too_many', max: MAX_ORIGINS };
    }

    const origins: string[] = [];

    for (const entry of input) {
        if (typeof entry !== 'string') {
            return { ok: false, error: 'invalid', origin: String(entry) };
        }

        const origin = normaliseOrigin(entry);

        if (!origin) {
            return { ok: false, error: 'invalid', origin: entry };
        }

        if (origins.includes(origin)) {
            return { ok: false, error: 'duplicate', origin: entry };
        }

        origins.push(origin);
    }

    return { ok: true, origins };
};
