import { APIError } from 'better-auth/api';

/**
 * Logs the errors Better Auth answers with a 5xx of its own. Its router logs
 * any other error whole, in the console's format (src/lib/consoleErrors.ts).
 * With no `onError`, Better Auth also logs a database error's message as text,
 * which quotes the query and its params.
 */
export const authErrors = {
    onError: (error: unknown): void => {
        if (error instanceof APIError && error.statusCode >= 500) {
            console.error('auth: a request failed', error);
        }
    },
};
