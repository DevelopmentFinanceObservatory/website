import { apiKey } from '@better-auth/api-key';
import { generateRandomString } from 'better-auth/crypto';

import { KEY_PREFIX, KEY_RANDOM_LENGTH, signKey, tagSecrets } from './keyTag.ts';

export const API_KEY_PREFIX = KEY_PREFIX;

/**
 * They stay off the router, because a signed-in user could otherwise mint a key with any prefix,
 * switch a disabled key back on, or remove an expiry. Better Auth checks `disabledPaths` only in
 * its HTTP router, so server code still reaches `auth.api`.
 */
export const API_KEY_PATHS: readonly string[] = [
    '/api-key/create',
    '/api-key/update',
    '/api-key/delete',
    '/api-key/list',
    '/api-key/get',
];

/**
 * Stored in the clear, so an owner can tell keys apart. Three of the 32 random characters do not
 * help a guess.
 */
export const API_KEY_START_LENGTH = API_KEY_PREFIX.length + 3;

/**
 * Stored in the clear. Four, as the SDKs show a key (`dfo_k_***Qjsd`). They come from the checksum,
 * so they do not help a guess.
 */
export const API_KEY_TAIL_LENGTH = 4;

export const generateKey =
    (secrets: () => readonly string[]) =>
    ({ length, prefix }: { length: number; prefix: string | undefined }): string =>
        signKey(`${prefix ?? ''}${generateRandomString(length, 'a-z', 'A-Z')}`, secrets());

/**
 * The plugin's key-as-session is off, since a key could then act as its owner on every /api/auth/*
 * endpoint, account deletion included.
 */
export const apiKeyPlugin = (
    overrides: Parameters<typeof apiKey>[0] = {},
    { secrets = () => tagSecrets() }: { secrets?: () => readonly string[] } = {},
) =>
    apiKey({
        defaultPrefix: API_KEY_PREFIX,
        defaultKeyLength: KEY_RANDOM_LENGTH,
        customKeyGenerator: generateKey(secrets),
        rateLimit: { enabled: false },
        enableSessionForAPIKeys: false,
        enableMetadata: false,
        startingCharactersConfig: { shouldStore: true, charactersLength: API_KEY_START_LENGTH },
        ...overrides,
    });
