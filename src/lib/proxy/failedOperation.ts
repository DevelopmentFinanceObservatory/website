/**
 * Logs that `operation` failed, with the error's name alone. The message of
 * an error met while handling a credential can quote a key or a token.
 */
export const failedOperation = (operation: string, error: unknown): void =>
    console.error('operation_failed', {
        operation,
        error: error instanceof Error ? error.name : typeof error,
    });
