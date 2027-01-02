import 'server-only';

import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

export const GUEST_COOKIE = 'dfo_guest';
export const GUEST_MAX_AGE = 30 * 24 * 60 * 60;
const ALPHABET = 'abcdefghijklmnopqrstuvwxyz234567';
const guestId = /^guest_[a-z2-7]{26}$/;

const signature = (payload: string, key: string): Buffer =>
    createHmac('sha256', key).update('guest-identity\0').update(payload).digest();

const newGuestId = (): string => {
    let value = BigInt(0);

    for (const byte of randomBytes(16)) {
        value = (value << BigInt(8)) | BigInt(byte);
    }

    let encoded = '';

    for (let index = 0; index < 26; index++) {
        encoded = ALPHABET[Number(value & BigInt(31))] + encoded;
        value >>= BigInt(5);
    }

    return `guest_${encoded}`;
};

export const issueGuestCookie = (key: string, now = Date.now()): string => {
    const payload = `${newGuestId()}.${Math.floor(now / 1000) + GUEST_MAX_AGE}`;

    return `${payload}.${signature(payload, key).toString('base64url')}`;
};

export const guestSubject = (headers: Headers, now = Date.now()): string | undefined => {
    const key = process.env.CALLER_HMAC_KEY;

    if (!key) return undefined;

    const value = headers
        .get('cookie')
        ?.split(';')
        .map((part) => part.trim())
        .find((part) => part.startsWith(`${GUEST_COOKIE}=`))
        ?.slice(GUEST_COOKIE.length + 1);
    const [sub, expires, mac, extra] = value?.split('.') ?? [];

    if (
        !sub ||
        !guestId.test(sub) ||
        !expires ||
        !/^\d{10}$/.test(expires) ||
        Number(expires) <= Math.floor(now / 1000) ||
        !mac ||
        !/^[A-Za-z0-9_-]{43}$/.test(mac) ||
        extra !== undefined
    ) {
        return undefined;
    }

    const expected = signature(`${sub}.${expires}`, key);
    const decoded = Buffer.from(mac, 'base64url');

    return timingSafeEqual(expected, decoded) ? sub : undefined;
};
