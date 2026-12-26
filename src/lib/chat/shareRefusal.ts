import { problem } from '../proxy/problem.ts';
import type { SharesError } from './apisShares.ts';

/**
 * The problem documents the share routes answer when dfo-apis refuses or
 * fails a call. No path-alias dependency, so `node --test` imports it.
 */

/** Whether asking again can succeed: what the error says, and else whether
 *  it names no status, as one does when dfo-apis gave no readable answer. */
export const isRetryable = ({
    retryable,
    status,
}: Pick<SharesError, 'retryable' | 'status'>): boolean => retryable ?? status === undefined;

/**
 * What `POST /api/share` answers when dfo-apis refuses a share create. A
 * spent share allowance (counted by dfo-apis per network address) is 429
 * `share_limit`, with dfo-apis' Retry-After. A payload over dfo-apis' bound
 * (10 MiB) is 413 `payload_too_large`, the code the route gives a request
 * body over its own bound. A refusal a retry can outlive, and a call dfo-apis
 * never answered, is 502 `transient_unavailable`, with dfo-apis' Retry-After.
 * An idempotency key dfo-apis holds for another body is 422
 * `idempotency_key_reused`, on which the browser starts again with a new key.
 * Any other refusal, such as `frame_unavailable` or `binding_invalid`, would
 * meet the same answer again, so it is `share_refused`: 422 for a refusal of
 * the request, 502 for a fault of dfo-apis' own. Both carry dfo-apis' code in
 * `upstream_code`, and its cause (`expired` on a `frame_unavailable`) in
 * `cause`, which the share box words (postVersionShare, shareFailure).
 */
export const sharesRefusal = (error: SharesError): Response => {
    if (error.code === 'payload_too_large') {
        return problem({
            status: 413,
            code: 'payload_too_large',
            detail: 'The share is over the 10 MiB a share holds.',
            retryable: false,
        });
    }

    if (error.code === 'allowance_exhausted') {
        return problem({
            status: 429,
            code: 'share_limit',
            detail: "This network has made today's shares. Try again tomorrow.",
            retryable: true,
            headers: error.retryAfterS ? { 'Retry-After': String(error.retryAfterS) } : undefined,
        });
    }

    if (error.code === 'account_deleting') {
        return problem({
            status: 403,
            code: 'account_deleting',
            detail: 'This account is being deleted, so it cannot make shares.',
            retryable: false,
        });
    }

    if (error.code === 'idempotency_key_reused') {
        return problem({
            status: 422,
            code: 'idempotency_key_reused',
            detail: 'This share changed while it was being made. Try again to make a new one.',
            retryable: false,
        });
    }

    console.error('share: dfo-apis refused the share', {
        code: error.code,
        status: error.status,
        cause: error.causeCode,
    });

    const extra = {
        upstream_code: error.code,
        ...(error.causeCode ? { cause: error.causeCode } : {}),
    };

    if (isRetryable(error)) {
        return problem({
            status: 502,
            code: 'transient_unavailable',
            detail: 'The share could not be made right now. Try again in a minute.',
            retryable: true,
            headers: error.retryAfterS ? { 'Retry-After': String(error.retryAfterS) } : undefined,
            extra,
        });
    }

    // A reply the site cannot read is dfo-apis' own fault, whatever its status.
    const faulty = error.code === 'backend_invalid' || (error.status ?? 0) >= 500;

    return problem({
        status: faulty ? 502 : 422,
        code: 'share_refused',
        detail: 'This share cannot be made as it stands.',
        retryable: false,
        extra,
    });
};

/** A withdrawal stays gone. Other read failures answer 502 with dfo-apis'
 *  code, retryable when a retry can outlive the refusal or none came. */
export const sharesReadFailure = (error: SharesError): Response => {
    if (error.status === 410 && error.code === 'version_withdrawn') {
        return problem({
            status: 410,
            code: error.code,
            detail: 'The share was withdrawn.',
            retryable: false,
            headers: { 'Cache-Control': 'no-store' },
        });
    }

    console.error('share: dfo-apis failed a share read', {
        code: error.code,
        status: error.status,
    });

    const retryable = isRetryable(error);

    return problem({
        status: 502,
        code: error.code,
        detail: retryable
            ? 'The share could not be read right now. Try again in a minute.'
            : 'The share could not be read.',
        retryable,
    });
};
