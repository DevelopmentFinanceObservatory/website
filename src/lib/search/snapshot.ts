/**
 * Search snapshot shares: capture (mint and pin). A snapshot share holds
 * `{spec_id, content_version, artifact_digest}`. Capture mints the part with
 * the default options and pins the file they render, the one the share's
 * download link serves. dfo-apis keeps the version's canonical frame for as
 * long as any of its artifacts is pinned, so the version outlives the working
 * tier. The share view reads the frozen observations back from dfo-apis
 * (`GET /api/datasets/{spec_id}/{content_version}/observations`, see
 * `fetchSnapshotObservations` in searchClient.ts).
 *
 * This module has no DOM, database, or path-alias dependency, so
 * `node --test` imports it directly. `searchShare.ts` captures through it and
 * `/api/download-pin` pins a downloaded version through it.
 */

import { createHash } from 'node:crypto';

import type {
    ArtifactEntryModel,
    Manifest,
    MintOptions,
    PinRequest,
    ProblemDetails,
} from '@developmentfinance/client/wire';

import { apisCall } from '../apis/call.ts';

import { datasetsFetch } from './datasetsFetch.ts';
import { operationPath, pollOperation } from './operationPoll.ts';
import { refusalRetryable } from './refusalRetryable.ts';
import type { ComponentCreateRequest, VersionFacts } from './v2/types.ts';
import {
    isWithdrawal,
    isWithdrawnRefusal,
    isWithdrawnVersion,
    namedWithdrawal,
    THIS_VERSION_WITHDRAWN,
    withdrawal,
} from './withdrawn.ts';
import { SPEC_SHAPE, VERSION_SHAPE } from './versionLink.ts';
import { keepDigest, requestVersionFile, type VersionPathError } from './versionRequest.ts';

/** The fields of a Datasets manifest this module reads. */
export type SnapshotManifest = Pick<Manifest, 'content_version' | 'definition' | 'artifacts'>;

/** The rendering a file was made with, as a manifest lists it
 *  (`MintOptions` dumped without its unset fields). */
export type FileRendering = Required<Pick<MintOptions, 'format' | 'bundle'>>;

/** What a mint without options renders (dfo-apis' `MintOptions` defaults), a
 *  CSV bundle. A snapshot capture mints and pins this rendering. */
export const MINT_DEFAULT_RENDERING: FileRendering = { format: 'csv', bundle: true };

// A rendering that sets any of these (every MintOptions member beside `format` and `bundle`) is
// reshaped, enriched or cut, so it is a different file from the plain one with the same format and
// bundle. A null or false member is unset.
const RESHAPES = [
    'columns',
    'pivot',
    'groupby',
    'layout',
    'without_party_totals',
] as const satisfies readonly (keyof MintOptions)[];

/**
 * The listed file made with exactly `format` and `bundle` and no reshape or cut, or
 * undefined. A version manifest lists every rendering stored for the
 * version, so the first bundle it lists can be an xlsx or column-enriched
 * one. A statistics artifact carries no format and never matches.
 */
export const renderingArtifact = <
    TArtifact extends Pick<ArtifactEntryModel, 'artifact_digest' | 'rendering'>,
>(
    artifacts: readonly TArtifact[] | undefined,
    { format, bundle }: FileRendering,
): TArtifact | undefined =>
    artifacts?.find(
        ({ artifact_digest, rendering }) =>
            !!artifact_digest &&
            rendering.format === format &&
            rendering.bundle === bundle &&
            RESHAPES.every((key) => !rendering[key]),
    );

/** The pin was refused for good or cannot be attempted, so the snapshot would
 *  expire with the working tier. POST /api/share answers this code as the
 *  `platform_code` of its `platform_refused` problem. */
export const PIN_REFUSED = 'pin_refused';

/** The pin did not happen for a reason a later try can outlive
 *  (refusalRetryable): the door's daily allowance is spent, it is busy or at
 *  fault, or it cannot be reached. POST /api/share answers this code as
 *  the `platform_code` of its `platform_refused` problem. */
export const PIN_UNAVAILABLE = 'pin_unavailable';

/** The first artifact the manifest lists with a digest, or undefined. */
const firstArtifact = (manifest: SnapshotManifest) =>
    manifest.artifacts?.find((artifact) => artifact.artifact_digest);

// Upstream bounds: a synchronous mint runs up to the mint door's own 120 s
// timeout (an over-budget one answers 202 at once and is polled under the
// caller's deadline); the version read and the pin answer in seconds.
const MINT_TIMEOUT_MS = 120_000;
const DOOR_TIMEOUT_MS = 20_000;

const poster =
    (base: string, fetchImpl: typeof fetch) =>
    async (
        path: string,
        body: unknown,
        { headers = {}, timeoutMs }: { headers?: Record<string, string>; timeoutMs: number },
    ) => {
        const res = await apisCall(fetchImpl, `${base}${path}`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', ...headers },
            body: JSON.stringify(body),
            cache: 'no-store',
            signal: AbortSignal.timeout(timeoutMs),
        });

        const answer = await res.json().catch(() => null);

        return {
            ok: res.ok,
            status: res.status,
            body: res.ok ? answer : namedWithdrawal(answer),
        };
    };

// A version's Datasets API path. The ids can come from a mint's manifest,
// so each is encoded as one segment.
const versionPath = (specId: string, contentVersion: string): string =>
    `/api/datasets/${encodeURIComponent(specId)}/${encodeURIComponent(contentVersion)}`;

type PinOptions = {
    base: string;
    specId: string;
    contentVersion: string;
    artifactDigest: string;
    /** `x-dfo-principal`; it must equal dfo-apis'
     *  DATASETS_PIN_FIRST_PARTY_PRINCIPAL. */
    principal: string;
    /** Names the end caller on the pin's headers (endCallerOf in
     *  versionShare.ts); without it the pin names none. */
    nameCaller?: (headers: Headers) => void;
    fetchImpl?: typeof fetch;
};

/**
 * Pins one artifact of a version, so it outlives the working tier's 30 days.
 * Throws `PIN_UNAVAILABLE` when a later try can succeed, a door that cannot
 * be reached included, and `PIN_REFUSED` when it refuses for good; either
 * carries the platform's `detail` (else its code) as the cause, its code as
 * `platformCode`, and whether asking again can succeed as `retryable`. Data
 * that was withdrawn throws its `withdrawal`.
 */
export const pinArtifact = async ({
    base,
    specId,
    contentVersion,
    artifactDigest,
    principal,
    nameCaller,
    fetchImpl = datasetsFetch,
}: PinOptions): Promise<void> => {
    const caller = new Headers();

    nameCaller?.(caller);

    const pinned = await poster(base, fetchImpl)(
        `${versionPath(specId, contentVersion)}/pin`,
        { schema_version: 1, artifact_digest: artifactDigest } satisfies PinRequest,
        {
            headers: { ...Object.fromEntries(caller), 'x-dfo-principal': principal },
            timeoutMs: DOOR_TIMEOUT_MS,
        },
    ).catch((error: unknown) => ({ ok: false, status: 0, body: { retryable: true }, error }));

    if (!pinned.ok) {
        if (isWithdrawnRefusal(pinned.body)) {
            throw withdrawal();
        }

        const retryable = refusalRetryable(pinned.body, pinned.status);

        throw Object.assign(
            new Error(retryable ? PIN_UNAVAILABLE : PIN_REFUSED, {
                cause: new Error(
                    pinned.body?.detail ?? pinned.body?.code ?? `pin ${pinned.status}`,
                ),
            }),
            {
                platformCode: pinned.body?.code ?? null,
                retryable,
            },
        );
    }
};

/** The `withdrawal` that refusal `body` of a downloaded version stands for, or
 *  null. `version_replaced` is one here, since the version was built already:
 *  it was withdrawn and has a successor, and its file is refused as well. */
const downloadWithdrawal = (body: unknown): Error | null =>
    isWithdrawnRefusal(body)
        ? withdrawal()
        : isWithdrawnVersion(body)
          ? withdrawal(THIS_VERSION_WITHDRAWN)
          : null;

/** pinArtifact for a version the reader downloads (downloadWithdrawal). */
export const pinDownload = (options: PinOptions): Promise<void> =>
    pinArtifact(options).catch((error: unknown) => {
        throw (
            downloadWithdrawal({ code: (error as { platformCode?: unknown }).platformCode }) ??
            error
        );
    });

/** A downloaded `/v2` version the pin door did not keep because dfo-apis
 *  keeps no v2 version (keepDownloadedVersion). */
export const VERSION_NOT_KEPT = 'version_not_kept';

/**
 * Keeps a downloaded `/v2` version on the pin door as a snapshot capture
 * keeps a share's (captureVersion): the `cv_` as the version and its CSV
 * digest (keepDigest in versionRequest.ts) as the artifact, naming the end
 * caller with `nameCaller`. With `DFO_V2_KEEPING` off dfo-apis takes every
 * pin on its v1 path, which has no record of a `/v2` version and answers
 * `snapshot_not_found`; that refusal throws `VERSION_NOT_KEPT`. Any other
 * refusal throws as pinDownload does.
 */
export const keepDownloadedVersion = async (options: PinOptions): Promise<void> => {
    try {
        await pinDownload(options);
    } catch (error) {
        if ((error as { platformCode?: unknown }).platformCode === 'snapshot_not_found') {
            throw new Error(VERSION_NOT_KEPT, { cause: error });
        }

        throw error;
    }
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
}: Omit<PinOptions, 'principal'> & { mintToken: () => string }): Promise<void> => {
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

type CaptureOptions = {
    base: string;
    specId: string;
    definition: unknown;
    /** The version the mint must land on to be pinned; a mint that lands
     *  elsewhere throws `snapshot_version_moved` and pins nothing. */
    expectedContentVersion?: string;
    /** `x-dfo-principal` for the pin; it must equal dfo-apis'
     *  DATASETS_PIN_FIRST_PARTY_PRINCIPAL. */
    principal: string | undefined;
    pollDeadlineMs: number;
    fetchImpl?: typeof fetch;
};

/**
 * Mints the part with the default options and pins the file they render
 * (MINT_DEFAULT_RENDERING), which a snapshot share's download link serves.
 * Resolves to the version and the digest it pinned. Throws on a refused mint
 * (the platform's code as the message, and `retryable`), `PIN_REFUSED` when
 * the manifest lists no such file, and `PIN_REFUSED` or `PIN_UNAVAILABLE` when the pin
 * cannot be made, so no unpinned snapshot is ever stored.
 */
export const captureSnapshot = async ({
    base,
    specId,
    definition,
    expectedContentVersion,
    principal,
    pollDeadlineMs,
    fetchImpl = datasetsFetch,
}: CaptureOptions): Promise<CapturedSnapshot> => {
    // dfo-apis refuses every pin without the principal: fail before minting.
    if (!principal) {
        throw new Error(PIN_REFUSED, { cause: new Error('DFO_PRINCIPAL is not set') });
    }

    const post = poster(base, fetchImpl);

    const minted = await post(
        '/api/datasets',
        {
            schema_version: 1,
            input: {
                kind: 'spec_id',
                spec_id: specId,
                definition,
            },
        },
        { timeoutMs: MINT_TIMEOUT_MS },
    );

    if (!minted.ok) {
        if (isWithdrawnRefusal(minted.body)) {
            throw withdrawal();
        }

        throw Object.assign(new Error(minted.body?.code ?? `mint ${minted.status}`), {
            retryable: refusalRetryable(minted.body, minted.status),
        });
    }

    // An over-budget mint answers 202 with an operation envelope; a done
    // poll needs no principal. Every poll reads the operation by its
    // checked id, and the poll path a response names is ignored.
    let manifest = minted.body as
        (Partial<SnapshotManifest> & Partial<Pick<ProblemDetails, 'code'>>) | null;

    if (minted.status === 202) {
        const operation = minted.body?.operation;
        const pollPath = operationPath(operation?.operation_id);

        if (!pollPath) {
            throw new Error(`mint ${minted.status}`, {
                cause: new Error('the mint named no valid operation id'),
            });
        }

        manifest = await pollOperation(
            { ...operation, poll: pollPath },
            {
                fetchImpl: () =>
                    apisCall(fetchImpl, `${base}${pollPath}`, {
                        cache: 'no-store',
                        signal: AbortSignal.timeout(DOOR_TIMEOUT_MS),
                    }),
                deadlineMs: pollDeadlineMs,
            },
        );
    }

    if (typeof manifest?.content_version !== 'string') {
        throw new Error(manifest?.code ?? `mint ${minted.status}`);
    }

    const capturedSpecId = manifest.definition?.spec_id ?? specId;
    const contentVersion = manifest.content_version;

    if (expectedContentVersion && contentVersion !== expectedContentVersion) {
        throw new Error('snapshot_version_moved', { cause: new Error(contentVersion) });
    }

    // An async mint's done manifest lists every rendering of the version,
    // so the default one is picked by its rendering.
    const digest = renderingArtifact(manifest.artifacts, MINT_DEFAULT_RENDERING)?.artifact_digest;

    if (!digest) {
        throw new Error(PIN_REFUSED, { cause: new Error('mint listed no default rendering') });
    }

    await pinArtifact({
        base,
        specId: capturedSpecId,
        contentVersion,
        artifactDigest: digest,
        principal,
        fetchImpl,
    });

    return { specId: capturedSpecId, contentVersion, artifactDigest: digest };
};

/** What a snapshot capture stores for a part. `version` is set when the
 *  capture took a `/v2` version, and then equals `contentVersion`. */
export type CapturedSnapshot = {
    specId: string;
    contentVersion: string;
    artifactDigest: string;
    version?: string;
};

/** The file a `/v2` capture keeps the version by: its CSV. The pin route
 *  takes the SHA-256 of the version's `parquet` or `csv` file, and the v1
 *  version door lists the CSV under that digest, so the old download path
 *  (sharedSnapshotFile) serves a CSV, as for a v1 share. */
const VERSION_CAPTURE_FILE = { format: 'csv', bundle: false };

type VersionCaptureOptions = Omit<CaptureOptions, 'definition' | 'expectedContentVersion'>;

/**
 * Captures the part on the `/v2` version path: requests its latest version
 * (route 8, following a 202's job to the version's facts, see
 * versionRequest.ts) and keeps it through the pin route with the `cv_` as
 * the version and `sha256:<csv sha256>` as the digest, which dfo-apis
 * takes as a keep of the v2 version. Resolves to the version and digest it
 * kept, which the v1 version and observations doors also read, so a share
 * stored here opens on either path. Throws the problem's code, with its
 * `retryable`, on a refused request or failed build, `PIN_REFUSED` when the
 * facts list no CSV digest, and `PIN_REFUSED` or `PIN_UNAVAILABLE` when the keep cannot be
 * made.
 */
export const captureVersion = async ({
    base,
    specId,
    principal,
    pollDeadlineMs,
    fetchImpl = datasetsFetch,
}: VersionCaptureOptions): Promise<CapturedSnapshot> => {
    if (!principal) {
        throw new Error(PIN_REFUSED, { cause: new Error('DFO_PRINCIPAL is not set') });
    }

    const requested = await requestVersionFile(specId, VERSION_CAPTURE_FILE, {
        base,
        fetchImpl,
        deadlineMs: pollDeadlineMs,
        signal: AbortSignal.timeout(MINT_TIMEOUT_MS),
    }).catch((error: unknown) => {
        const refused = error as Partial<VersionPathError>;

        throw typeof refused.status === 'number' && !isWithdrawal(error)
            ? Object.assign(
                  new Error(refused.code ?? `version ${refused.status}`, { cause: error }),
                  { retryable: refused.retryable },
              )
            : error;
    });
    const sha256 = requested.file.sha256;

    if (!requested.version || !sha256) {
        throw new Error(PIN_REFUSED, { cause: new Error('the version listed no csv sha256') });
    }

    const captured = {
        specId: requested.dataset,
        contentVersion: requested.version,
        artifactDigest: `sha256:${sha256}`,
        version: requested.version,
    };

    await pinArtifact({
        base,
        specId: captured.specId,
        contentVersion: captured.contentVersion,
        artifactDigest: captured.artifactDigest,
        principal,
        fetchImpl,
    });

    return captured;
};

/** A snapshot share's capture: on the `/v2` version path when `versions`
 *  (V2_VERSIONS_ENABLED) is on, else the v1 mint and pin. */
export const captureShareSnapshot = ({
    versions,
    ...options
}: CaptureOptions & { versions: boolean }): Promise<CapturedSnapshot> =>
    versions ? captureVersion(options) : captureSnapshot(options);

type FramePinOptions = Omit<CaptureOptions, 'principal' | 'expectedContentVersion'> & {
    contentVersion: string;
    principal: string;
};

/**
 * Pins a downloaded version, so the version link (`/data?spec=&v=`) keeps
 * opening and reads its rows from dfo-apis. The first artifact the version
 * lists is pinned, already pinned or not, and dfo-apis then keeps the
 * version's canonical frame. A version listing none is minted again and
 * pinned only when the mint lands on the same version. Resolves to what it
 * did; throws on a refusal, the `withdrawal` of a withdrawn version among
 * them (downloadWithdrawal), and `snapshot_version_moved` when the data has
 * moved on.
 */
export const pinVersionFrame = async ({
    contentVersion,
    ...capture
}: FramePinOptions): Promise<'already_pinned' | 'pinned' | 'minted'> => {
    const { base, specId, principal, fetchImpl = datasetsFetch } = capture;
    const res = await apisCall(fetchImpl, `${base}${versionPath(specId, contentVersion)}`, {
        cache: 'no-store',
        signal: AbortSignal.timeout(DOOR_TIMEOUT_MS),
    });

    if (!res.ok) {
        throw (
            downloadWithdrawal(await res.json().catch(() => null)) ??
            new Error(`version ${res.status}`)
        );
    }

    const artifact = firstArtifact((await res.json()) as SnapshotManifest);

    // A pinned tier can still lack this principal's retention reference. The
    // pin door repairs it on a repeat call, so a listed artifact always pins.
    if (artifact?.artifact_digest) {
        await pinDownload({
            base,
            specId,
            contentVersion,
            artifactDigest: artifact.artifact_digest,
            principal,
            fetchImpl,
        });

        return artifact.tier === 'pinned' ? 'already_pinned' : 'pinned';
    }

    await captureSnapshot({ ...capture, expectedContentVersion: contentVersion });

    return 'minted';
};

/** The largest /api/download-pin body read, in bytes: room for a
 *  definition. */
export const MAX_DOWNLOAD_PIN_BODY = 256_000;

export type DownloadPinRequest = {
    specId: string;
    contentVersion: string;
    definition: Record<string, unknown> | null;
    /** A `/v2` download's `sha256:<csv sha256>` (keepDigest), which keeps the
     *  version (keepDownloadedVersion) in place of the v1 pin; null on the v1
     *  path. */
    keep: string | null;
};

const KEEP_SHAPE = /^sha256:[0-9a-f]{64}$/;

/**
 * A /api/download-pin body, read up to `MAX_DOWNLOAD_PIN_BODY`, or null
 * when it is malformed: a spec and version of the link's shape, a
 * definition object (or none), and a `keep` digest of its shape (or none).
 * The route mints with the definition when the version lists no artifact.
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

    const { specId, contentVersion, definition, keep } = body as Record<string, unknown>;

    if (
        typeof specId !== 'string' ||
        !SPEC_SHAPE.test(specId) ||
        typeof contentVersion !== 'string' ||
        !VERSION_SHAPE.test(contentVersion) ||
        (keep != null && (typeof keep !== 'string' || !KEEP_SHAPE.test(keep)))
    ) {
        return null;
    }

    if (definition != null && (typeof definition !== 'object' || Array.isArray(definition))) {
        return null;
    }

    return {
        specId,
        contentVersion,
        definition: (definition as Record<string, unknown> | null | undefined) ?? null,
        keep: typeof keep === 'string' ? keep : null,
    };
};
