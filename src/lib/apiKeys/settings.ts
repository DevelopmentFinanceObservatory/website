/** Apart from the code that stores keys, so that `node --test` loads them with no database. */

const DEFAULT_MAX_PER_ACCOUNT = 5;

/**
 * Limits belong to the account and every key's calls count against them, so this cap is
 * housekeeping and not a security control.
 */
export const maxKeysPerAccount = (value: string | undefined): number => {
    const parsed = Number(value?.trim());

    return Number.isSafeInteger(parsed) && parsed >= 1 ? parsed : DEFAULT_MAX_PER_ACCOUNT;
};

export const parseAdminEmails = (value: string | undefined): ReadonlySet<string> =>
    new Set(
        (value ?? '')
            .split(',')
            .map((email) => email.trim().toLowerCase())
            .filter(Boolean),
    );

export type AdminCandidate = { id: string; email: string; emailVerified: boolean };

/** An unverified address could be anyone's, so it never admits. */
export const isAdmin = (
    user: AdminCandidate | null | undefined,
    admins: ReadonlySet<string>,
): boolean => !!user && user.emailVerified === true && admins.has(user.email.trim().toLowerCase());

export const adminFrom = (
    user: AdminCandidate | null | undefined,
    adminEmails: string | undefined,
): { id: string; email: string } | null =>
    user && isAdmin(user, parseAdminEmails(adminEmails))
        ? { id: user.id, email: user.email }
        : null;

/** The key plugin's limit on a name. */
export const MAX_LABEL_LENGTH = 32;

export const parseLabel = (value: unknown): string | null => {
    if (typeof value !== 'string') {
        return null;
    }

    const label = value.trim();

    return label.length >= 1 &&
        label.length <= MAX_LABEL_LENGTH &&
        !/[\u0000-\u001f\u007f]/.test(label)
        ? label
        : null;
};

/** The largest value of `user.api_rate_limit`, a 32-bit integer. */
export const MAX_LIMIT = 2_147_483_647;

export type LimitInput = { ok: true; limit: number | null } | { ok: false };

export const parseLimitInput = (value: unknown): LimitInput => {
    if (typeof value !== 'string') {
        return { ok: false };
    }

    const text = value.trim();

    if (text === '') {
        return { ok: true, limit: null };
    }

    if (!/^\d{1,10}$/.test(text)) {
        return { ok: false };
    }

    const limit = Number(text);

    return limit >= 1 && limit <= MAX_LIMIT ? { ok: true, limit } : { ok: false };
};

export const parseDailyLimitInput = (value: unknown): LimitInput => parseLimitInput(value);

export const parseEmailInput = (value: unknown): string | null => {
    if (typeof value !== 'string') {
        return null;
    }

    const email = value.trim().toLowerCase();

    return email.length <= 320 && /^[^\s@]+@[^\s@]+$/.test(email) ? email : null;
};

const LIMIT_NOTICES: Record<string, string> = {
    saved: 'The limit was saved.',
    cleared: 'The limit was cleared. The account is on the default.',
    'no-account': 'No account has that email, so nothing changed.',
    invalid: 'Enter an account email and a positive whole number, or leave the limit empty.',
};

/** `Object.hasOwn`, so `?limit=__proto__` finds nothing instead of throwing. */
export const limitNotice = (code: string): string | undefined =>
    Object.hasOwn(LIMIT_NOTICES, code) ? LIMIT_NOTICES[code] : undefined;
