/**
 * Where an API key is read from: `Authorization: Bearer dfo_…` or `X-API-Key: dfo_…`. A value
 * without the `dfo_` prefix is not a key (the harness token on /mcp, another service's key), so the
 * call is anonymous. Two key values that differ are refused, and a key past MAX_KEY_LENGTH is
 * refused unread.
 */

const KEY_PREFIX = 'dfo_';

/** Keys are 52 characters (src/lib/auth/keyTag). */
export const MAX_KEY_LENGTH = 128;

export const API_KEY_HEADER = 'x-api-key';

export type KeyRead =
    | { kind: 'none' }
    | { kind: 'key'; key: string }
    // Both headers, with different values.
    | { kind: 'conflict' }
    | { kind: 'too-long' };

const BEARER = /^bearer\s+(\S.*)$/i;

export const bearerKey = (authorization: string | null): string | undefined => {
    const token = authorization?.trim().match(BEARER)?.[1]?.trim();

    return token?.startsWith(KEY_PREFIX) ? token : undefined;
};

const aliasKey = (value: string | null): string | undefined => {
    const trimmed = value?.trim();

    return trimmed?.startsWith(KEY_PREFIX) ? trimmed : undefined;
};

export const readApiKey = (headers: Headers): KeyRead => {
    const bearer = bearerKey(headers.get('authorization'));
    const alias = aliasKey(headers.get(API_KEY_HEADER));

    if (bearer !== undefined && alias !== undefined && bearer !== alias) {
        return { kind: 'conflict' };
    }

    const key = bearer ?? alias;

    if (key === undefined) {
        return { kind: 'none' };
    }

    return key.length > MAX_KEY_LENGTH ? { kind: 'too-long' } : { kind: 'key', key };
};

/** Anywhere in the value and whatever the scheme, so the proxy never passes a key on. */
export const carriesKey = (value: string): boolean => /(?:^|[^A-Za-z0-9_])dfo_/.test(value);

export const hasKeyPrefix = (key: string): boolean => key.startsWith(KEY_PREFIX);
