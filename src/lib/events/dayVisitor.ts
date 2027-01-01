import { createHmac, randomBytes } from 'node:crypto';

import { sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';

import { clientAddress, limiterBucket } from '../proxy/caller.ts';
import { safeErrorCode } from './limits.ts';

/**
 * An HMAC over the client address's bucket and the User-Agent, keyed by a random salt that serves
 * one UTC day. The first event of a day deletes every earlier day's salt, so a past day's keys
 * cannot be recomputed from the live database (backups keep a deleted salt until they expire). Rows
 * that also have a user id or a consented visitor id join across days through those. Nothing is
 * stored on the device, and the key is kept out of the event log line and PostHog.
 */
type SaltTx = Pick<NodePgDatabase, 'execute'>;
export type SaltDb = { transaction: <T>(run: (tx: SaltTx) => Promise<T>) => Promise<T> };

const KEY_LENGTH = 32;
const SALT_BYTES = 32;
const SALT_LOCK = 0x64617973; // 'days'

export const utcDay = (at: Date): string => at.toISOString().slice(0, 10);

/**
 * A call for a day already followed by a later one throws, so a deleted day's salt is never made
 * again.
 */
export const fetchDaySalt = (db: SaltDb, day: string): Promise<Buffer> =>
    db.transaction(async (tx) => {
        // One get-or-create at a time across every server, so a call for an earlier day cannot pass
        // the later-day check on a snapshot taken before another server's newer day committed.
        // A server that stalls with the lock costs the others a null key after 2 s.
        await tx.execute(sql`set local lock_timeout = '2s'`);
        await tx.execute(sql`select pg_advisory_xact_lock(${SALT_LOCK})`);
        await tx.execute(sql`
            insert into day_salt (day, salt)
            select ${day}::date, ${randomBytes(SALT_BYTES)}::bytea
            where not exists (select 1 from day_salt where day > ${day}::date)
            on conflict (day) do nothing`);
        await tx.execute(sql`delete from day_salt where day < ${day}::date`);

        const { rows } = await tx.execute<{ salt: Buffer }>(
            sql`select salt from day_salt where day = ${day}::date`,
        );
        const salt = rows[0]?.salt;

        if (!salt) {
            throw new Error(`no visitor key salt for ${day}`);
        }

        return salt;
    });

// A new Chrome major ships every 28 days and desktop Chrome updates itself, so one more than
// STALE_MAJORS behind is almost always a script under an old User-Agent. dfo-analytics applies the
// same rule to request logs (macro is_stale_desktop_chrome).
const CHROME_BASE_MAJOR = 133;
const CHROME_BASE_DAY = Date.UTC(2025, 1, 4);
const CHROME_CYCLE_MS = 28 * 86_400_000;
const STALE_MAJORS = 3;
const DESKTOP = /Windows|Macintosh|X11; Linux|CrOS/;
const MOBILE = /Android|Mobile/;

export const isStaleDesktopChrome = (userAgent: string, at: Date): boolean => {
    const major = /Chrome\/(\d+)/.exec(userAgent)?.[1];

    if (major === undefined || !DESKTOP.test(userAgent) || MOBILE.test(userAgent)) {
        return false;
    }

    const expected =
        CHROME_BASE_MAJOR + Math.floor((at.getTime() - CHROME_BASE_DAY) / CHROME_CYCLE_MS);

    return Number(major) < expected - STALE_MAJORS;
};

export const dayVisitorKey = (salt: Buffer, bucket: string, userAgent: string): string =>
    createHmac('sha256', salt).update(`${bucket}\n${userAgent}`).digest('hex').slice(0, KEY_LENGTH);

/**
 * Null without a client address, for a stale desktop Chrome or with a malformed TRUSTED_PROXY_HOPS.
 * `at` is the moment the key is for, so a caller that also stores a timestamp keys the row's day.
 */
export const dayVisitorResolver = (
    db: SaltDb,
    hops: number | { problem: string },
    now: () => Date = () => new Date(),
): ((headers: Headers | null, at?: Date) => Promise<string | null>) => {
    let cached: { day: string; salt: Promise<Buffer> } | undefined;

    const saltFor = (day: string): Promise<Buffer> => {
        if (cached?.day === day) {
            return cached.salt;
        }

        const salt = fetchDaySalt(db, day);

        if (cached === undefined || day > cached.day) {
            cached = { day, salt };
            salt.catch(() => {
                if (cached?.salt === salt) cached = undefined;
            });
        }

        return salt;
    };

    return async (headers, at = now()) => {
        if (headers === null || typeof hops !== 'number') {
            return null;
        }

        const address = clientAddress(headers.get('x-forwarded-for'), hops);

        if (!address) {
            return null;
        }

        const userAgent = headers.get('user-agent') ?? '';

        if (isStaleDesktopChrome(userAgent, at)) {
            return null;
        }

        try {
            const salt = await saltFor(utcDay(at));

            return dayVisitorKey(salt, limiterBucket(address), userAgent);
        } catch (error) {
            console.warn('day visitor key not computed', safeErrorCode(error));

            return null;
        }
    };
};
