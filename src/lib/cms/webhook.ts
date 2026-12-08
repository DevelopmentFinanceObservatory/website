/**
 * Sanity's publish webhook: the check of its signature and the expiry of the
 * site's copy. The route in src/app/api/cms/revalidate passes the secret,
 * the clock and the expiry, so `node --test` can call this with its own.
 */

import { decodeSignatureHeader, isValidSignature, SIGNATURE_HEADER_NAME } from '@sanity/webhook';

import { readBoundedText } from '../proxy/boundedBody.ts';
import { notFoundProblem, problem, requestInvalidProblem } from '../proxy/problem.ts';

export const REVALIDATE_PATH = '/api/cms/revalidate';

// A webhook body is a document id and type. Anything larger is another caller.
export const MAX_WEBHOOK_BODY = 10_000;

// Sanity gives a delivery 30 seconds and retries a failed one twice, 30
// seconds apart, so its last attempt starts two minutes after its first. A
// signature older than five minutes is a recording of an earlier call.
export const MAX_SIGNATURE_AGE_MS = 5 * 60_000;

// A body within the cap arrives in one read. A caller that holds the stream
// open would otherwise keep the request until the platform ends it.
const BODY_READ_MS = 5_000;

// Next dates a cached entry by when it is stored, so a render that read the
// old copy before the expiry and stores its page after it leaves the old
// copy counted as fresh. The copy is expired again this long after the
// first time: longer than the read's 3-second limit (READ_TIMEOUT_MS in
// loader.ts) and the render that follows it. A render that takes longer
// still can keep the old copy for the period.
const SETTLE_MS = 10_000;

const unsigned = (): Response =>
    problem({
        status: 401,
        code: 'invalid_signature',
        detail: 'The request carries no valid Sanity signature.',
        retryable: false,
    });

/** When the signature was made, in milliseconds, or null when the header is
 *  not a signature. */
const signedAt = (signature: string): number | null => {
    try {
        return decodeSignatureHeader(signature).timestamp;
    } catch {
        return null;
    }
};

type RevalidateDeps = {
    /** SANITY_WEBHOOK_SECRET, or undefined while the webhook is off. */
    secret: string | undefined;
    now: () => number;
    /** Expires the site's cached copy. */
    expire: () => void;
    /** How long the body may take to arrive, in milliseconds. */
    bodyReadMs?: number;
    /** Runs a task after the answer, as Next's `after` does. */
    later: (task: () => Promise<void>) => void;
    /** Waits before the second expiry, SETTLE_MS unless a test sets it. */
    settle?: () => Promise<void>;
};

const wait = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, SETTLE_MS));

/**
 * Answers a call to POST /api/cms/revalidate. Without a secret the route
 * does not exist. A call is refused before its body is read when it carries
 * no signature, after at most MAX_WEBHOOK_BODY bytes when it is larger, and
 * after `bodyReadMs` when its body does not end. A signed call expires the
 * copy, and again after `settle`, once it is answered.
 */
export const handleRevalidate = async (
    request: Request,
    { secret, now, expire, later, bodyReadMs = BODY_READ_MS, settle = wait }: RevalidateDeps,
): Promise<Response> => {
    if (!secret) {
        return notFoundProblem(REVALIDATE_PATH);
    }

    const signature = request.headers.get(SIGNATURE_HEADER_NAME);
    const madeAt = signature === null ? null : signedAt(signature);

    if (signature === null || madeAt === null || Math.abs(now() - madeAt) > MAX_SIGNATURE_AGE_MS) {
        return unsigned();
    }

    // The signature covers the bytes as sent, so the body is read as text.
    const body = await readBoundedText(
        request.body,
        MAX_WEBHOOK_BODY,
        AbortSignal.timeout(bodyReadMs),
    ).catch(() => undefined);

    if (body === undefined) {
        return requestInvalidProblem('The request body could not be read.');
    }

    if (body === null) {
        return problem({
            status: 413,
            code: 'payload_too_large',
            detail: `The request body is over ${MAX_WEBHOOK_BODY} bytes.`,
            retryable: false,
        });
    }

    if (!(await isValidSignature(body, signature, secret))) {
        return unsigned();
    }

    // Each correctly signed call expires the copy, a retry of a delivered
    // call included. A retry costs up to two more renders of each page that
    // is visited, so calls are not told apart by Sanity's idempotency-key.
    expire();
    console.info(JSON.stringify({ severity: 'INFO', event: 'cms.revalidate' }));
    later(async () => {
        await settle();
        expire();
        console.info(JSON.stringify({ severity: 'INFO', event: 'cms.revalidate.again' }));
    });

    return Response.json({ revalidated: true }, { headers: { 'Cache-Control': 'no-store' } });
};
