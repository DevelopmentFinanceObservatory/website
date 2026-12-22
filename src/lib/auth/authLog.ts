import { APIError } from 'better-auth/api';

import { failureText } from '../failure.ts';

type Level = 'debug' | 'info' | 'warn' | 'error';

/** Better Auth's log lines, with each error as failureText has it. */
export const authLogger = {
    log: (level: Level, message: string, ...details: unknown[]): void =>
        console[level](
            `[Better Auth]: ${message}`,
            ...details.map((detail) => (detail instanceof Error ? failureText(detail) : detail)),
        ),
};

/**
 * What Better Auth does with an error a request threw. An answer meant for the
 * caller (an APIError) goes out as it is. Any other error is logged and
 * answered with a bare 500: left to the library, a database error's message
 * is logged as text, and its router logs the error whole.
 */
export const authErrors = {
    onError: (error: unknown): void => {
        if (error instanceof APIError && error.statusCode < 500) {
            return;
        }

        console.error('auth: a request failed', failureText(error));

        if (!(error instanceof APIError)) {
            throw new APIError('INTERNAL_SERVER_ERROR');
        }
    },
};
