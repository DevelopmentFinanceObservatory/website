/**
 * The site-visitor token, so the rate limiter can count a reader's calls per visitor rather than
 * per address.
 *
 * The `dfo_v` cookie is `<id>.<expires>.<tag>`. The HMAC key is derived from CALLER_HMAC_KEY under
 * the label `visitor-token`, so its tags never match the caller digests made under that key.
 * Rotating CALLER_HMAC_KEY voids every token, and the next page load issues a new one.
 *
 * The token says only that this server issued it to someone who loaded a page: any client can get
 * one, so the per-address backstop is the ceiling.
 *
 * No Next.js imports, so `node --test` and src/instrumentation.ts can load it.
 */
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

export const VISITOR_COOKIE = 'dfo_v';
/** In seconds: a day, so a tab left open overnight keeps it. */
export const VISITOR_TOKEN_TTL = 24 * 60 * 60;

const LABEL = 'visitor-token';
const ID_BYTES = 16;
const TAG_BYTES = 32;
const TOKEN = /^([A-Za-z0-9_-]{22})\.(\d{1,12})\.([A-Za-z0-9_-]{43})$/;
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

/** Except over plain http to localhost, so `next start` on a laptop keeps the cookie. */
export const secureCookieFor = (url: URL): boolean =>
    url.protocol === 'https:' || !LOCAL_HOSTS.has(url.hostname);

export type VisitorToken = { id: string; expires: number };

export const visitorKey = (callerKey: string): Buffer =>
    createHmac('sha256', callerKey).update(LABEL).digest();

const tagFor = (key: Buffer, signed: string): Buffer =>
    createHmac('sha256', key).update(signed).digest();

export const mintVisitorToken = (
    key: Buffer,
    now: number,
    id: string = randomBytes(ID_BYTES).toString('base64url'),
): string => {
    const signed = `${id}.${Math.floor(now / 1000) + VISITOR_TOKEN_TTL}`;

    return `${signed}.${tagFor(key, signed).toString('base64url')}`;
};

/** Null when invalid or expired. The tag is compared in constant time. */
export const verifyVisitorToken = (
    token: string,
    key: Buffer,
    now: number,
): VisitorToken | null => {
    const match = TOKEN.exec(token);

    if (!match) {
        return null;
    }

    const [, id = '', expiresText = '', tagText = ''] = match;
    const tag = Buffer.from(tagText, 'base64url');
    const expected = tagFor(key, `${id}.${expiresText}`);

    if (tag.length !== TAG_BYTES || !timingSafeEqual(tag, expected)) {
        return null;
    }

    const expires = Number(expiresText);

    return expires * 1000 > now ? { id, expires } : null;
};

const visitorCookies = (cookieHeader: string | null): string[] =>
    (cookieHeader ?? '').split(';').flatMap((pair) => {
        const at = pair.indexOf('=');

        return at !== -1 && pair.slice(0, at).trim() === VISITOR_COOKIE
            ? [pair.slice(at + 1).trim()]
            : [];
    });

const readToken = (headers: Headers, key: Buffer, now: number): VisitorToken | null => {
    for (const value of visitorCookies(headers.get('cookie'))) {
        const token = verifyVisitorToken(value, key, now);

        if (token) {
            return token;
        }
    }

    return null;
};

// Derived once per CALLER_HMAC_KEY, which is read per call so a test can change the env.
let derived: { callerKey: string; key: Buffer } | undefined;

const currentKey = (): Buffer | null => {
    const callerKey = process.env.CALLER_HMAC_KEY;

    if (!callerKey) {
        return null;
    }

    if (derived?.callerKey !== callerKey) {
        derived = { callerKey, key: visitorKey(callerKey) };
    }

    return derived.key;
};

/** Does not read VISITOR_LIMITS_ENABLED, so callers must check visitorLimitsOn. */
export const readVisitor = (headers: Headers, now: number = Date.now()): string | null => {
    const key = currentKey();

    return key ? (readToken(headers, key, now)?.id ?? null) : null;
};

/** When it is false, no anonymous call is counted per visitor and no cookie is issued. */
export const visitorLimitsEnabled = (): boolean =>
    !['false', '0', 'off', 'no'].includes(
        process.env.VISITOR_LIMITS_ENABLED?.trim().toLowerCase() ?? '',
    );

export const visitorLimitsOn = (): boolean => visitorLimitsEnabled() && currentKey() !== null;

const KEY_PROBLEM =
    'CALLER_HMAC_KEY is unset: no visitor cookie is issued, and anonymous calls are counted per address';

/**
 * Without CALLER_HMAC_KEY no token can be signed, so every reader would share an address's
 * allowance: a production server with visitor limits on throws, and refuses to start. Otherwise it
 * warns once through `log`.
 */
export const checkVisitorKey = (
    production: boolean,
    log: (message: string) => void = console.warn,
): void => {
    if (currentKey()) {
        return;
    }

    if (production && visitorLimitsEnabled()) {
        throw new Error(KEY_PROBLEM);
    }

    log(KEY_PROBLEM);
};

export type VisitorCookie = {
    name: typeof VISITOR_COOKIE;
    value: string;
    httpOnly: true;
    secure: boolean;
    sameSite: 'lax';
    path: '/';
    maxAge: number;
};

export type PageRequest = { method: string; headers: Headers; url: string };

/**
 * Null unless one is due: on a GET while visitorLimitsOn is true and the request has no valid
 * token, or one with less than half its life left. A renewal keeps the id, so the visitor's counts
 * carry over. Next strips the headers that would tell a prefetch apart, so prefetches renew it too.
 */
export const issueVisitorCookie = (
    request: PageRequest,
    now: number = Date.now(),
): VisitorCookie | null => {
    if (request.method !== 'GET') {
        return null;
    }

    const key = visitorLimitsEnabled() ? currentKey() : null;

    if (!key) {
        return null;
    }

    const held = readToken(request.headers, key, now);

    if (held && held.expires * 1000 - now > (VISITOR_TOKEN_TTL * 1000) / 2) {
        return null;
    }

    const url = new URL(request.url);

    return {
        name: VISITOR_COOKIE,
        value: mintVisitorToken(key, now, held?.id),
        httpOnly: true,
        secure: secureCookieFor(url),
        sameSite: 'lax',
        path: '/',
        maxAge: VISITOR_TOKEN_TTL,
    };
};
