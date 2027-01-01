import type { BetterAuthOptions, BetterAuthPlugin } from 'better-auth';
import { APIError, createAuthMiddleware } from 'better-auth/api';
import { captcha, emailOTP } from 'better-auth/plugins';

import { CLIENT_IP_HEADER } from './clientIp.ts';
import { codeLimitKeys, type Allowance, type CodeLimitKey } from './codeLimit.ts';
import {
    CODE_MINUTES,
    isThrowawayAddress,
    signInCodeMessage,
    type EmailSignInConfig,
} from './emailSignIn.ts';

export const SEND_CODE_PATH = '/email-otp/send-verification-otp';
export const CODE_SIGN_IN_PATH = '/sign-in/email-otp';

// None of these emailOTP features applies here, and each would be another way to send mail.
const UNUSED_CODE_PATHS = [
    '/email-otp/check-verification-otp',
    '/email-otp/verify-email',
    '/email-otp/request-password-reset',
    '/forget-password/email-otp',
    '/email-otp/reset-password',
    '/email-otp/request-email-change',
    '/email-otp/change-email',
];

export type EmailSignInDeps = {
    sendMail: (message: {
        from: string;
        to: string;
        subject: string;
        text: string;
        html: string;
    }) => Promise<void>;
    takeAllowance: (keys: CodeLimitKey[]) => Promise<Allowance>;
    siteVerifyURL?: string;
};

/** The Turnstile check runs before any hook. Codes are stored encrypted under the auth secret. */
export const emailSignInOptions = (config: EmailSignInConfig, deps: EmailSignInDeps) => {
    // emailOTP logs and drops a send's error, then answers success. The send records its request
    // here and the guard's after hook turns that into CODE_NOT_SENT.
    const unsent = new WeakSet<Request>();
    let warnedNoClientIp = false;

    const isSend = (ctx: { path?: string }) => ctx.path === SEND_CODE_PATH;

    const guard = {
        id: 'email-code-guard',
        hooks: {
            before: [
                {
                    matcher: isSend,
                    handler: createAuthMiddleware(async (ctx) => {
                        const { email, type } = (ctx.body ?? {}) as {
                            email?: unknown;
                            type?: unknown;
                        };

                        if (type !== 'sign-in') {
                            throw APIError.from('BAD_REQUEST', {
                                code: 'SIGN_IN_CODES_ONLY',
                                message: 'Only sign-in codes are sent.',
                            });
                        }

                        // The endpoint's own validation refuses anything else.
                        if (typeof email !== 'string') {
                            return;
                        }

                        if (isThrowawayAddress(email)) {
                            throw APIError.from('BAD_REQUEST', {
                                code: 'THROWAWAY_EMAIL',
                                message: 'Use a permanent email address.',
                            });
                        }

                        const clientIp = ctx.headers?.get(CLIENT_IP_HEADER) ?? null;

                        if (!clientIp && !warnedNoClientIp) {
                            warnedNoClientIp = true;
                            console.warn(
                                'sign-in code: no client IP, so these sends share one network cap. Check TRUSTED_PROXY_HOPS.',
                            );
                        }

                        const allowance = await deps.takeAllowance(
                            codeLimitKeys(ctx.context.secret, email, clientIp),
                        );

                        if (!allowance.ok) {
                            throw APIError.from('TOO_MANY_REQUESTS', {
                                code: 'TOO_MANY_CODES',
                                message: `Too many codes sent. Try again in ${Math.ceil(allowance.retryAfterS / 60)} minutes.`,
                            });
                        }
                    }),
                },
            ],
            after: [
                {
                    matcher: isSend,
                    handler: createAuthMiddleware(async (ctx) => {
                        if (ctx.request && unsent.has(ctx.request)) {
                            throw APIError.from('SERVICE_UNAVAILABLE', {
                                code: 'CODE_NOT_SENT',
                                message: 'The code could not be sent. Try again in a few minutes.',
                            });
                        }
                    }),
                },
            ],
        },
    } satisfies BetterAuthPlugin;

    return {
        disabledPaths: UNUSED_CODE_PATHS,
        plugins: [
            emailOTP({
                expiresIn: CODE_MINUTES * 60,
                allowedAttempts: 3,
                storeOTP: 'encrypted',
                sendVerificationOTP: async ({ email, otp }, ctx) => {
                    try {
                        await deps.sendMail({
                            from: config.from,
                            to: email,
                            ...signInCodeMessage(otp),
                        });
                    } catch (error) {
                        // The message is not logged, since a refusal quotes the recipient. AWS
                        // errors have AccessDenied or MessageRejected in name.
                        const { name, code, responseCode, command } = error as {
                            name?: string;
                            code?: string;
                            responseCode?: number;
                            command?: string;
                        };

                        console.error('sign-in code: send failed', {
                            name,
                            code,
                            responseCode,
                            command,
                        });

                        if (ctx?.request) {
                            unsent.add(ctx.request);
                        }
                    }
                },
            }),
            captcha({
                provider: 'cloudflare-turnstile',
                secretKey: config.turnstileSecretKey,
                endpoints: [SEND_CODE_PATH],
                siteVerifyURLOverride: deps.siteVerifyURL,
            }),
            guard,
        ],
    } satisfies Pick<BetterAuthOptions, 'disabledPaths' | 'plugins'>;
};
