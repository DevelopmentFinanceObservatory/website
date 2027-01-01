import 'server-only';

import { notFound, redirect } from 'next/navigation';

import { auth } from '@/lib/auth/auth';
import { getUser } from '@/lib/auth/session';
import { db } from '@/lib/db';

import { tagSecrets } from '@/lib/auth/keyTag';
import { ACCOUNT_DAILY_LIMIT, KEYED_LIMIT } from '@/lib/proxy/rateLimit';

import { createKeyService } from './service';
import { adminFrom, maxKeysPerAccount } from './settings';
import { keyUsage } from './usage';

// src/instrumentation.ts lets production start without the secrets while keys are switched off.
const tagSecretsSet = (): boolean => {
    try {
        tagSecrets();

        return true;
    } catch {
        return false;
    }
};

export const keyService = createKeyService({
    auth,
    db,
    maxPerAccount: () => maxKeysPerAccount(process.env.API_KEYS_MAX_PER_ACCOUNT),
    defaultDailyLimit: () => ACCOUNT_DAILY_LIMIT,
    defaultRateLimit: () => KEYED_LIMIT,
    canMint: tagSecretsSet,
    usage: () => keyUsage(db),
});

export const requireUser = async (next: string) => {
    const user = await getUser();

    if (!user) {
        redirect(`/login?next=${encodeURIComponent(next)}`);
    }

    return user;
};

/**
 * Every admin page and admin action must call it, since an action is a POST anyone can send. The
 * error shell of `notFound()` differs from the 404 of a URL that matches no route, so a visitor who
 * compares the two can tell the route exists.
 */
export const requireAdmin = async () => {
    const admin = adminFrom(await getUser(), process.env.ADMIN_EMAILS);

    if (!admin) {
        notFound();
    }

    return admin;
};
