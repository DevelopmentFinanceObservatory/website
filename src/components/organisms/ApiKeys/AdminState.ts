import type { AccountQuota, AdminKey } from '@/lib/apiKeys/service';

export const ADMIN_PAGE_SIZE = 50;

export type AdminRevealedKey = { id: string; key: string };

export type AdminKeyResult = { ok: true; created: AdminRevealedKey } | { ok: false; error: string };

export type AdminAccountKeys = { keys: AdminKey[]; quota: AccountQuota };

export type AdminDoneResult = { ok: true; message?: string } | { ok: false; error: string };

/** Passed as props, so the organism does not import from the app folder. */
export type AdminActions = {
    // Null when the lookup fails.
    loadKeys: (userId: string) => Promise<AdminAccountKeys | null>;
    createKey: (email: string, label: string) => Promise<AdminKeyResult>;
    deleteKey: (keyId: string) => Promise<AdminDoneResult>;
    // Empty text clears the cap, so the key spends only its account's quota.
    setKeyLimit: (keyId: string, limit: string) => Promise<AdminDoneResult>;
    // Resets today's API call count to 0, the account's keys' caps included.
    resetUsage: (userId: string) => Promise<AdminDoneResult>;
    // Per minute. Empty text clears it.
    setAccountLimit: (email: string, limit: string) => Promise<AdminDoneResult>;
    // Empty text clears it.
    setAccountDailyLimit: (email: string, limit: string) => Promise<AdminDoneResult>;
};

/** `admin` is an account whose verified email is in ADMIN_EMAILS. */
export type AdminRole = 'admin' | 'standard';

export const ROLE_LABELS: Record<AdminRole, string> = {
    admin: 'Admin User',
    standard: 'Standard User',
};

export type AdminUserView = {
    id: string;
    email: string;
    role: AdminRole;
    createdAt: Date;
    activeKeys: number;
    accountLimit: number | null;
    accountDailyLimit: number | null;
};

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "18 Nov 2026 at 4:13PM", in UTC so server and browser agree. */
export const formatDateTime = (date: Date): string => {
    const hours = date.getUTCHours();
    const minutes = String(date.getUTCMinutes()).padStart(2, '0');

    return `${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]} ${date.getUTCFullYear()} at ${hours % 12 || 12}:${minutes}${hours < 12 ? 'AM' : 'PM'}`;
};

/** "18 Nov 2026", in UTC. */
export const formatDay = (date: Date): string =>
    `${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]} ${date.getUTCFullYear()}`;
