/**
 * Keeps a downloaded version: cites it in dfo-apis, so the version link printed
 * in the bundle keeps opening. `/s/<id>/download` and `/api/download-pin` cite
 * through it.
 *
 * This module has no DOM, database, or path-alias dependency, so
 * `node --test` imports it directly.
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

/** The citation did not happen for a reason a later try can outlive
 *  (refusalRetryable). */
export const PIN_UNAVAILABLE = 'pin_unavailable';

/** A downloaded version dfo-apis does not hold under the digest downloaded. */
export const VERSION_NOT_KEPT = 'version_not_kept';

// The version facts and the citation answer in seconds.
const DOOR_TIMEOUT_MS = 20_000;

/** The `withdrawal` that refusal `body` of a downloaded version stands for, or
 *  null. `version_replaced` is one here, since the version was built already:
 *  it was withdrawn and has a successor, and its file is refused as well. */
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
    /** The version's `sha256:<csv sha256>` (keepDigest in versionRequest.ts). */
    artifactDigest: string;
    /** Names the end caller on both calls (endCallerOf in versionShare.ts);
     *  without it they name none. */
    nameCaller?: (headers: Headers) => void;
    mintToken: () => string;
    fetchImpl?: typeof fetch;
};

/**
 * Cite the fixed version a ready v2 bundle was made from. Verify the digest
 * against the version facts before using the website's citation credential.
 * Both calls name the end caller with `nameCaller`.
 * Facts or a create refused because the version was withdrawn throw its
 * `withdrawal` (downloadWithdrawal).
 * A version whose retention is `permanent` is cited already. Every download
 * cites as the website, so the create's idempotency key is made from the
 * version: retries and downloads of one version that cross make one
 * citation. A 401 means dfo-apis refused the website's credential; it
 * throws `PIN_REFUSED` with that as the cause.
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
    // The key is the body's own digest: a retry repeats it, and no other body reuses it.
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

/** The largest /api/download-pin body read, in bytes. */
export const MAX_DOWNLOAD_PIN_BODY = 256_000;

export type DownloadPinRequest = {
    specId: string;
    contentVersion: string;
    /** The version's `sha256:<csv sha256>` (keepDigest). Null in a body from a
     *  page loaded before `/v2` downloads, which names no file to keep. */
    keep: string | null;
};

const KEEP_SHAPE = /^sha256:[0-9a-f]{64}$/;

/**
 * A /api/download-pin body, read up to `MAX_DOWNLOAD_PIN_BODY`, or null
 * when it is malformed: a spec and version of the link's shape, and a `keep`
 * digest of its shape (or none).
 */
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
