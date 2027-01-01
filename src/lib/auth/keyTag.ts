/**
 * The signed tag at the end of every API key, so the proxy can turn away a made-up key before it
 * reads the key store.
 *
 * A key follows the client contract's `key-format` rule: `dfo_k_`, a base62 body, then a
 * 6-character checksum, the CRC32 of the body. The body is 32 random letters, then an 8-character
 * tag, the first 8 bytes of an HMAC-SHA-256 of the prefix and the letters. The secret of a key is
 * its letters. The tag only proves that this server minted it, and the checksum lets a client catch
 * a mistyped key.
 *
 * The first of API_KEY_TAG_SECRETS signs and every one verifies. To rotate, add the new secret to
 * the end in one revision, then move it first in the next, so no instance meets a key it cannot
 * check. Removing a secret voids every key it signed, and keys do not expire, so remove one only
 * after its keys are replaced.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';
import { crc32 } from 'node:zlib';

export const KEY_PREFIX = 'dfo_k_';
export const KEY_TAG_LENGTH = 8;
export const KEY_CHECKSUM_LENGTH = 6;
export const KEY_RANDOM_LENGTH = 32;
export const MIN_SECRET_LENGTH = 32;

const ENV = 'API_KEY_TAG_SECRETS';
const BASE62 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
const ZERO = BigInt(0);
const SIXTY_TWO = BigInt(62);

const base62 = (n: bigint, width: number): string => {
    let digits = '';

    for (let rest = n; rest > ZERO; rest /= SIXTY_TWO) {
        digits = BASE62[Number(rest % SIXTY_TWO)] + digits;
    }

    return digits.padStart(width, '0');
};

export const keyTag = (signed: string, secret: string): string => {
    const head = createHmac('sha256', secret).update(signed).digest().readBigUInt64BE(0);

    return base62(head % SIXTY_TWO ** BigInt(KEY_TAG_LENGTH), KEY_TAG_LENGTH);
};

export const keyChecksum = (body: string): string =>
    base62(BigInt(crc32(body)), KEY_CHECKSUM_LENGTH);

export const parseTagSecrets = (raw: string | undefined): string[] => {
    const secrets = (raw ?? '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);

    if (secrets.length === 0) {
        throw new Error(`${ENV} is not set: API keys can be neither made nor checked`);
    }

    if (secrets.some((s) => s.length < MIN_SECRET_LENGTH)) {
        throw new Error(`${ENV}: every secret must be at least ${MIN_SECRET_LENGTH} characters`);
    }

    return secrets;
};

export const tagSecrets = (env: Record<string, string | undefined> = process.env): string[] =>
    parseTagSecrets(env[ENV]);

export const signKey = (signed: string, secrets: readonly string[]): string => {
    const signer = secrets[0];

    if (!signer) {
        throw new Error(`${ENV} is not set: API keys cannot be made`);
    }

    const tagged = `${signed}${keyTag(signed, signer)}`;

    return `${tagged}${keyChecksum(tagged.slice(KEY_PREFIX.length))}`;
};

const KEY_SHAPE = new RegExp(
    `^(${KEY_PREFIX}[A-Za-z]{${KEY_RANDOM_LENGTH}})([0-9A-Za-z]{${KEY_TAG_LENGTH}})([0-9A-Za-z]{${KEY_CHECKSUM_LENGTH}})$`,
);

export const hasValidTag = (key: string, secrets: readonly string[]): boolean => {
    const match = KEY_SHAPE.exec(key);

    if (!match) {
        return false;
    }

    const [, signed, tag, checksum] = match as unknown as [string, string, string, string];

    if (keyChecksum(`${signed}${tag}`.slice(KEY_PREFIX.length)) !== checksum) {
        return false;
    }

    const given = Buffer.from(tag);

    // Every secret is tried, so the time taken does not say which one matched.
    return secrets.reduce(
        (found, secret) => timingSafeEqual(Buffer.from(keyTag(signed, secret)), given) || found,
        false,
    );
};
