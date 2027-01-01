'use server';

import { revalidatePath } from 'next/cache';

import { keyService, requireAdmin } from '@/lib/apiKeys/server';
import {
    limitNotice,
    parseDailyLimitInput,
    parseEmailInput,
    parseLimitInput,
} from '@/lib/apiKeys/settings';

import type {
    AdminAccountKeys,
    AdminDoneResult,
    AdminKeyResult,
} from '@/components/organisms/ApiKeys/AdminState';

/* A server action is a POST anyone can send, so each one runs the admin gate first and narrows
   its arguments. Next.js refuses an action whose Origin is not the page's host, which is the
   CSRF check. The log line of a mutation never has a key. */

const PATH = '/admin/api-keys';

const REFUSALS = {
    label_invalid: 'Give the key a name of 1 to 32 characters.',
    name_taken: 'That account already has a key with that name.',
    cap_reached: 'That account holds as many keys as it may.',
    no_such_account: 'No account has that email.',
    keys_unavailable:
        'No key can be made while API_KEY_TAG_SECRETS is not set.',
    not_found: 'That key was not found.',
    failed: "Today's usage could not be reset. Try again.",
} as const;

const LIMIT_INVALID = 'Enter a positive whole number, or leave it empty for the default.';

export const adminLoadKeys = async (userId: unknown): Promise<AdminAccountKeys | null> => {
    await requireAdmin();

    if (typeof userId !== 'string' || !userId) {
        return null;
    }

    try {
        const [keys, quota] = await Promise.all([
            keyService.adminUserKeys(userId),
            keyService.accountQuota(userId),
        ]);

        return { keys, quota };
    } catch (error) {
        console.error("admin: an account's keys did not load", error);

        return null;
    }
};

/** Answers with the key, once. */
export const adminCreateKey = async (email: unknown, label: unknown): Promise<AdminKeyResult> => {
    const admin = await requireAdmin();
    const address = parseEmailInput(email);

    if (!address) {
        return { ok: false, error: 'That account has no valid email address.' };
    }

    const result = await keyService.adminCreate(admin.email, address, label);

    if (!result.ok) {
        return { ok: false, error: REFUSALS[result.reason] };
    }

    revalidatePath(PATH);

    return { ok: true, created: { id: result.id, key: result.key } };
};

export const adminDeleteKey = async (keyId: unknown): Promise<AdminDoneResult> => {
    const admin = await requireAdmin();

    if (typeof keyId !== 'string' || !(await keyService.adminDelete(admin.email, keyId))) {
        return { ok: false, error: REFUSALS.not_found };
    }

    revalidatePath(PATH);

    return { ok: true };
};

export const adminSetKeyLimit = async (
    keyId: unknown,
    limit: unknown,
): Promise<AdminDoneResult> => {
    const admin = await requireAdmin();
    const parsed = parseDailyLimitInput(limit);

    if (typeof keyId !== 'string' || !parsed.ok) {
        return { ok: false, error: LIMIT_INVALID };
    }

    if (!(await keyService.adminSetKeyDailyLimit(admin.email, keyId, parsed.limit))) {
        return { ok: false, error: REFUSALS.not_found };
    }

    revalidatePath(PATH);

    return { ok: true };
};

/** Resets today's API call count to 0, the account's keys' caps included. */
export const adminResetUsage = async (userId: unknown): Promise<AdminDoneResult> => {
    const admin = await requireAdmin();

    const result =
        typeof userId === 'string'
            ? await keyService.adminResetUsage(admin.email, userId)
            : 'no_such_account';

    if (result !== 'reset') {
        return { ok: false, error: REFUSALS[result] };
    }

    revalidatePath(PATH);

    return { ok: true };
};

export const adminSetLimit = async (email: unknown, limit: unknown): Promise<AdminDoneResult> => {
    const admin = await requireAdmin();
    const address = parseEmailInput(email);
    const parsed = parseLimitInput(limit);

    if (!address || !parsed.ok) {
        return { ok: false, error: LIMIT_INVALID };
    }

    const done = await keyService.adminSetLimit(admin.email, address, parsed.limit);

    revalidatePath(PATH);

    return done
        ? { ok: true, message: limitNotice(parsed.limit === null ? 'cleared' : 'saved') }
        : { ok: false, error: limitNotice('no-account') ?? 'No account has that email.' };
};

export const adminSetDailyLimit = async (
    email: unknown,
    limit: unknown,
): Promise<AdminDoneResult> => {
    const admin = await requireAdmin();
    const address = parseEmailInput(email);
    const parsed = parseDailyLimitInput(limit);

    if (!address || !parsed.ok) {
        return { ok: false, error: LIMIT_INVALID };
    }

    const done = await keyService.adminSetDailyLimit(admin.email, address, parsed.limit);

    revalidatePath(PATH);

    return done
        ? { ok: true, message: limitNotice(parsed.limit === null ? 'cleared' : 'saved') }
        : { ok: false, error: limitNotice('no-account') ?? 'No account has that email.' };
};
