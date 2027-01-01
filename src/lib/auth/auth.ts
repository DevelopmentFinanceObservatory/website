import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { APIError, createAuthMiddleware } from 'better-auth/api';
import { nextCookies } from 'better-auth/next-js';

import { counterDb, db } from '@/lib/db';
import * as schema from '../../../db/schema';
import { API_KEY_PATHS, apiKeyPlugin } from '@/lib/auth/apiKeyOptions';
import { CLIENT_IP_HEADER } from '@/lib/auth/clientIp';
import { TOKEN_PATHS } from '@/lib/auth/closedPaths';
import { takeCodeAllowance } from '@/lib/auth/codeLimit';
import { emailSignInConfig } from '@/lib/auth/emailSignIn';
import { ComponentAccountError } from '@/lib/auth/componentAccounts';
import { settleGuestMoves } from '@/lib/auth/guestMoves';
import { SharesError } from '@/lib/chat/apisShares';
import { takeDownSharesOf } from '@/lib/chat/shareStore';
import { CODE_SIGN_IN_PATH, emailSignInOptions } from '@/lib/auth/emailSignInOptions';
import { track, userWho } from '@/lib/events/track';
import { sendMail } from '@/lib/mail/send';

export type Provider = 'google' | 'github' | 'microsoft';

const keys = (name: string) => {
    const clientId = process.env[`${name}_CLIENT_ID`];
    const clientSecret = process.env[`${name}_CLIENT_SECRET`];

    return clientId && clientSecret ? { clientId, clientSecret } : null;
};

const google = keys('GOOGLE');
const github = keys('GITHUB');
const microsoft = keys('MICROSOFT');

/** A deployment missing a key has fewer buttons and no broken one. */
export const providersEnabled: Provider[] = [
    ...(google ? (['google'] as const) : []),
    ...(github ? (['github'] as const) : []),
    ...(microsoft ? (['microsoft'] as const) : []),
];

const deletionFailure = (error: unknown): { cause: string; status?: number; code?: string } => {
    if (error instanceof SharesError) return { cause: error.code };

    if (error instanceof ComponentAccountError) {
        return { cause: error.name, status: error.status, code: error.code };
    }

    return { cause: String(error) };
};

const emailConfig = emailSignInConfig(process.env);

if ('missing' in emailConfig && process.env.AUTH_EMAIL_FROM) {
    console.warn(`Email sign-in is off: ${emailConfig.missing.join(', ')} unset.`);
}

export const emailSignIn =
    'missing' in emailConfig ? null : { turnstileSiteKey: emailConfig.turnstileSiteKey };

const emailOptions =
    'missing' in emailConfig
        ? null
        : emailSignInOptions(emailConfig, {
              sendMail,
              takeAllowance: (keys) => takeCodeAllowance(counterDb, keys),
          });

export const auth = betterAuth({
    database: drizzleAdapter(db, { provider: 'pg', schema }),
    baseURL: process.env.BETTER_AUTH_URL,
    secret: process.env.BETTER_AUTH_SECRET,
    trustedOrigins: (process.env.DEV_ORIGINS ?? '')
        .split(',')
        .map((origin) => origin.trim())
        .filter(Boolean)
        .map((host) => `http://${host}:3000`),
    emailAndPassword: { enabled: false },
    socialProviders: {
        ...(google && { google }),
        ...(github && { github }),
        // 'common' admits personal and work or school accounts.
        ...(microsoft && { microsoft: { ...microsoft, tenantId: 'common' } }),
    },
    account: {
        // A provider links to an existing user only when it marks the address verified, and
        // otherwise the sign-in fails with account_not_linked. An email code proves the inbox. When
        // the user row's email was never verified, Better Auth first revokes the access that never
        // proved it.
        accountLinking: {
            enabled: true,
        },
    },
    user: {
        // Set while the account's deletion runs, so that no share token or guest move is stored
        // meanwhile.
        additionalFields: {
            deletingAt: { type: 'date', required: false, input: false, returned: false },
            componentsDeletedAt: { type: 'date', required: false, input: false, returned: false },
            apiRateLimit: { type: 'number', required: false, input: false, returned: false },
            apiDailyLimit: { type: 'number', required: false, input: false, returned: false },
        },
        // With no password to confirm with, Better Auth asks for a fresh session. Shares and
        // components live in dfo-apis, out of reach of the user row's cascade, so they are taken
        // down first. When one cannot be, the account stays. A share whose token dfo-apis refuses
        // is kept in `share_cleanup` for an operator and does not stop the deletion.
        deleteUser: {
            enabled: true,
            beforeDelete: async (doomed, request) => {
                try {
                    await takeDownSharesOf(request?.headers ?? new Headers(), doomed.id);
                } catch (error) {
                    console.error(
                        'auth: account deletion stopped, shares not removed',
                        deletionFailure(error),
                    );

                    throw new APIError('SERVICE_UNAVAILABLE', {
                        code: 'SHARES_NOT_REMOVED',
                        message:
                            'Your shared pages could not all be removed. Some may already be gone, but your account is still here. Try again in a minute to finish deleting it.',
                    });
                }
            },
        },
    },
    // With no cookie cache, a session removed in the database is gone at once.
    session: {
        cookieCache: { enabled: false },
    },
    // Set by the /api/auth route from the trusted X-Forwarded-For entry.
    advanced: {
        ipAddress: { ipAddressHeaders: [CLIENT_IP_HEADER] },
    },
    disabledPaths: [...TOKEN_PATHS, ...API_KEY_PATHS, ...(emailOptions?.disabledPaths ?? [])],
    hooks: {
        // The event has the provider only.
        after: createAuthMiddleware(async (ctx) => {
            const provider = ctx.path.startsWith('/callback/')
                ? (ctx.params?.id ?? null)
                : ctx.path === CODE_SIGN_IN_PATH
                  ? 'email'
                  : undefined;
            const signIn = provider !== undefined ? ctx.context.newSession : null;
            const user =
                signIn?.user ?? (ctx.path === '/get-session' ? ctx.context.session?.user : null);

            if (user) {
                await settleGuestMoves(ctx, db, { user: user.id, signIn: signIn !== null });
            }

            if (signIn && provider !== undefined) {
                await track(
                    'auth.signin',
                    { provider },
                    { ...userWho(signIn.user), headers: ctx.headers ?? null },
                );
            }
        }),
    },
    // `nextCookies()` goes last, as Better Auth asks, so that server actions and route handlers can
    // set the session cookie.
    plugins: [...(emailOptions?.plugins ?? []), apiKeyPlugin(), nextCookies()],
});

export type Session = typeof auth.$Infer.Session;
