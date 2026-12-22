import { asRecord } from '../asRecord.ts';

/**
 * Whether asking again can outlive a dfo-apis refusal: what the problem body
 * says, by its `retryable` or, on `/v2`, its `action`, and else the status
 * (408, 429 and 5xx).
 */
export const refusalRetryable = (body: unknown, status: number): boolean => {
    const problem = asRecord(body);

    if (typeof problem?.retryable === 'boolean') return problem.retryable;
    if (typeof problem?.action === 'string') return problem.action === 'retry';

    return status === 408 || status === 429 || status >= 500;
};
