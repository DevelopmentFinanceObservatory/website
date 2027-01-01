/**
 * Cites a downloaded version in dfo-apis, so the version link printed in the bundle keeps opening.
 * No DOM, database or path-alias dependency, so `node --test` imports this module directly.
 */

import { createHash } from 'node:crypto';

import { apisCall } from '../apis/call.ts';

import { datasetsFetch } from './datasetsFetch.ts';
import { refusalRetryable } from './refusalRetryable.ts';
import type { ComponentCreateRequest, VersionFacts } from './v2/types.ts';
import {
    isWithdrawnRefusal,
    isWithdrawnVersion,
    THIS_VERSION_WITHDRAWN,
    withdrawal,
} from './withdrawn.ts';
import { SPEC_SHAPE, VERSION_SHAPE } from './versionLink.ts';
import { keepDigest } from './versionRequest.ts';

/** The citation was refused for good, so the version may expire. */
export const PIN_REFUSED = 'pin_refused';

/** The citation did not happen for a reason a later try can outlive. */
export const PIN_UNAVAILABLE = 'pin_unavailable';

export const VERSION_NOT_KEPT = 'version_not_kept';

const DOOR_TIMEOUT_MS = 20_000;

/** `version_replaced` is a withdrawal here: the version was built already, so it was withdrawn and
 *  has a successor, and its file is refused as well. */
const downloadWithdrawal = (body: unknown): Error | null =>
    isWithdrawnRefusal(body)
        ? withdrawal()
        : isWithdrawnVersion(body)
          ? withdrawal(THIS_VERSION_WITHDRAWN)
          : null;

type CiteOptions = {
    base: string;
    specId: string;
    contentVersion: string;
    artifactDigest: string;
    nameCaller?: (headers: Headers) => void;
    mintToken: () => string;
    fetchImpl?: typeof fetch;
};

/**
 * Cites the version a v2 bundle was made from, after checking the digest against the version facts.
 * Throws the version's `withdrawal` when it was withdrawn. A 401 means dfo-apis refused the
 * website's credential, and throws `PIN_REFUSED` with that as the cause.
 * Every download cites as the website, so the idempotency key is made from the version and crossing
 * downloads of one version make one citation.
 */
export const citeDownloadedVersion = async ({
    base,
    specId,
    contentVersion,
    artifactDigest,
    nameCaller,
    mintToken,
    fetchImpl = datasetsFetch,
}: CiteOptions): Promise<void> => {
    const path = `/v2/datasets/${encodeURIComponent(specId)}/versions/${encodeURIComponent(contentVersion)}`;
    const factsHeaders = new Headers({ accept: 'application/json' });

    nameCaller?.(factsHeaders);

    const res = await apisCall(fetchImpl, new URL(path, base), {
        headers: factsHeaders,
        cache: 'no-store',
        signal: AbortSignal.timeout(DOOR_TIMEOUT_MS),
    });
    const answer: unknown = await res.json().catch(() => null);
    const facts = res.ok ? (answer as VersionFacts | null) : null;

    const withdrawn = res.ok ? null : downloadWithdrawal(answer);

    if (withdrawn) {
        throw withdrawn;
    }

    if (!res.ok && refusalRetryable(answer, res.status)) {
        throw new Error(PIN_UNAVAILABLE);
    }

    if (
        !facts ||
        typeof facts.dataset?.id !== 'string' ||
        !SPEC_SHAPE.test(facts.dataset.id) ||
        typeof facts.id !== 'string' ||
        !VERSION_SHAPE.test(facts.id) ||
        keepDigest(facts) !== artifactDigest
    ) {
        throw new Error(VERSION_NOT_KEPT);
    }

    if (facts.retention === 'permanent') {
        return;
    }

    const body = JSON.stringify({
        kind: 'citation',
        source: { dataset: facts.dataset.id, version: facts.id },
    } satisfies ComponentCreateRequest);
    // The key is the body's digest: a retry repeats it, and no other body reuses it.
    const headers = new Headers({
        'content-type': 'application/json',
        'idempotency-key': createHash('sha256').update(body).digest('base64url'),
    });

    nameCaller?.(headers);
    headers.set('authorization', `Bearer ${mintToken()}`);

    const citation = await apisCall(fetchImpl, new URL('/v2/components', base), {
        method: 'POST',
        headers,
        cache: 'no-store',
        redirect: 'error',
        signal: AbortSignal.timeout(DOOR_TIMEOUT_MS),
        body,
    });

    if (citation.ok) {
        await citation.body?.cancel();
    } else {
        const gone = downloadWithdrawal(await citation.json().catch(() => null));

        if (gone) {
            throw gone;
        }
    }

    if (citation.status === 401) {
        throw new Error(PIN_REFUSED, {
            cause: new Error('dfo-apis refused the website citation credential (401)'),
        });
    }

    if (citation.status !== 200 && citation.status !== 201) {
        throw new Error([404, 410].includes(citation.status) ? VERSION_NOT_KEPT : PIN_REFUSED);
    }
};

export const MAX_DOWNLOAD_PIN_BODY = 256_000;

export type DownloadPinRequest = {
    specId: string;
    contentVersion: string;
    /** The version's `sha256:<csv sha256>`, or null from a page loaded before `/v2` downloads,
     *  which names no file to keep. */
    keep: string | null;
};

const KEEP_SHAPE = /^sha256:[0-9a-f]{64}$/;

export const parseDownloadPin = (text: string): DownloadPinRequest | null => {
    let body: unknown;

    try {
        body = JSON.parse(text);
    } catch {
        return null;
    }

    if (!body || typeof body !== 'object' || Array.isArray(body)) {
        return null;
    }

    const { specId, contentVersion, keep } = body as Record<string, unknown>;

    if (
        typeof specId !== 'string' ||
        !SPEC_SHAPE.test(specId) ||
        typeof contentVersion !== 'string' ||
        !VERSION_SHAPE.test(contentVersion) ||
        (keep != null && (typeof keep !== 'string' || !KEEP_SHAPE.test(keep)))
    ) {
        return null;
    }

    return {
        specId,
        contentVersion,
        keep: typeof keep === 'string' ? keep : null,
    };
};
