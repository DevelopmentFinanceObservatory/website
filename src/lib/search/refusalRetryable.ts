import { asRecord } from '../asRecord.ts';

/** By the body's `retryable` or, on `/v2`, its `action`, and else by the status. */
export const refusalRetryable = (body: unknown, status: number): boolean => {
    const problem = asRecord(body);

    if (typeof problem?.retryable === 'boolean') return problem.retryable;
    if (typeof problem?.action === 'string') return problem.action === 'retry';

    return status === 408 || status === 429 || status >= 500;
};
