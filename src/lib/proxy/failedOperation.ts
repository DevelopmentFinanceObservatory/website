/** The error's name alone, since its message can quote a key or a token. */
export const failedOperation = (operation: string, error: unknown): void =>
    console.error('operation_failed', {
        operation,
        error: error instanceof Error ? error.name : typeof error,
    });
