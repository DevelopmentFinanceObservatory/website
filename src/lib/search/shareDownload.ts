/**
 * Share download links: `/s/<id>/download` sends the browser to the file of
 * one dataset behind a search share. This module picks the share's part and
 * the Datasets API door that serves its file, reads a live share's door
 * (serveLiveDownload), and picks the file a manifest lists. The route
 * (src/app/s/[id]/download/route.ts) answers with what it decides.
 *
 *   live     = the definition door, `GET /api/datasets/{spec}?format=&bundle=`,
 *              which serves the latest data. `format` is one of
 *              DATASET_FORMATS and `bundle` is `true` or `false`. Either
 *              left out takes DEFAULT_DOWNLOAD_CHOICES (a CSV bundle). A
 *              definition too large for the door's sync budget answers 202
 *              with an operation. A browser waits on the preparing page, and
 *              any other client is held while the route polls it.
 *   snapshot = the version door, `GET /api/datasets/{spec}/{cv}`, which
 *              lists every file stored for the version. The link serves the
 *              one its capture pinned, or a `/v2` version's plain CSV when
 *              the version lists that one no more (sharedSnapshotFile), and
 *              takes neither `format` nor `bundle`. A part captured on the
 *              `/v2` version path names its `version`, and while V2_VERSIONS_ENABLED is on
 *              the link reads the version's facts (route 10) and serves its
 *              CSV bundle through route 11, or the file stored under the
 *              part's digest when it has none (serveVersionDownload).
 *
 * `part` is a stored `partIndex`. It may be left out when every part of the
 * share resolves to one dataset, and the link then serves the first part.
 * Otherwise its absence is refused with the links that name each part. The
 * share panel prints one link per part as well when a snapshot's parts hold
 * different files of one dataset (shareDownloadLinks).
 *
 * Every link here is a path on the site. A Cloud Run request carries the
 * container's bind address as its origin, so a host read from the request
 * would send the reader nowhere.
 *
 * This module has no DOM, database, or path-alias dependency, so
 * `node --test` imports it directly.
 */

import type { OperationResource, ProblemDetails } from '@developmentfinance/client/wire';

import { apisCall } from '../apis/call.ts';

import { datasetsFetch } from './datasetsFetch.ts';
import { DEFAULT_DOWNLOAD_CHOICES } from './downloadOptions.ts';
import {
    OPERATION_DEADLINE,
    OPERATION_SHAPE,
    operationPath,
    pollOperation,
} from './operationPoll.ts';
import {
    DATASET_ID,
    pinnedVersionPath,
    readPinnedVersion,
    type SavedCalculationRead,
    VERSION_ID,
} from './pinnedVersionRead.ts';
import { artifactHref, DATASET_FORMATS } from './searchClient.ts';
import type { SearchShare, SearchShareRef } from './searchShare';
import { MINT_DEFAULT_RENDERING, renderingArtifact, type FileRendering } from './snapshot.ts';
import { isProblem } from './v2/problem.ts';
import {
    SPEC_SHAPE,
    storedDownload,
    VERSION_SHAPE,
    type VersionLinkDocument,
} from './versionLink.ts';
import {
    fileFor,
    keepDigest,
    requestVersionFacts,
    type VersionFacts,
    type VersionFile,
    type VersionPathError,
} from './versionRequest.ts';
import {
    isWithdrawal,
    isWithdrawnRefusal,
    isWithdrawnVersion,
    THIS_VERSION_WITHDRAWN,
    WITHDRAWN_TEXT,
} from './withdrawn.ts';

export type ShareDownload =
    | { kind: 'live'; specId: string; rendering: FileRendering; path: string }
    | {
          kind: 'snapshot';
          specId: string;
          contentVersion: string;
          artifactDigest: string | null;
          path: string;
          /** The `/v2` version the part captured, equal to contentVersion. */
          version?: string;
      }
    | { kind: 'refused'; status: 400 | 404; message: string };

type Query = { get(name: string): string | null; has(name: string): boolean };

const FORMAT_IDS: readonly string[] = DATASET_FORMATS.map((format) => format.id);
const PLAIN_CSV: FileRendering = { format: 'csv', bundle: false };
const PART_SHAPE = /^\d+$/;

const refused = (status: 400 | 404, message: string): ShareDownload => ({
    kind: 'refused',
    status,
    message,
});

const sharePath = (id: string): string => `/s/${encodeURIComponent(id)}`;

type DownloadPart = Pick<SearchShareRef, 'partIndex' | 'specId'> &
    Partial<Pick<SearchShareRef, 'contentVersion' | 'artifactDigest'>>;

/** One link for a shared file, or explicit links to each part when files differ. */
export const shareDownloadLinks = <TRef extends DownloadPart>(
    id: string,
    refs: readonly TRef[],
    mode: SearchShare['mode'],
): { path: string; ref: TRef | null }[] => {
    const path = `${sharePath(id)}/download`;
    const first = refs[0];

    if (
        !first ||
        refs.every(
            (ref) =>
                ref.specId === first.specId &&
                (mode === 'live' ||
                    (ref.contentVersion === first.contentVersion &&
                        ref.artifactDigest === first.artifactDigest)),
        )
    ) {
        return [{ path, ref: null }];
    }

    return refs.map((ref) => ({ path: `${path}?part=${ref.partIndex}`, ref }));
};

/** A plain-text answer of the download route, ending with the share's link. */
export const shareDownloadText = (id: string, text: string): string =>
    `${text}\n\nThe share: ${sharePath(id)}\n`;

/**
 * The page that waits on the Datasets API operation building a share's
 * file. It carries the rendering asked for, because the finished
 * operation's manifest lists every file stored for the version.
 */
export const preparingDownloadPath = (
    id: string,
    operationId: string,
    { format, bundle }: FileRendering,
): string =>
    `${sharePath(id)}/download/preparing?${new URLSearchParams({ op: operationId, format, bundle: String(bundle) })}`;

/**
 * A live link's `format` and `bundle`, each defaulting to
 * DEFAULT_DOWNLOAD_CHOICES, or the message refusing a value the door does
 * not take.
 */
const parseRendering = (query: Query): FileRendering | string => {
    const format = query.get('format') ?? DEFAULT_DOWNLOAD_CHOICES.format;
    const bundle = query.get('bundle') ?? String(DEFAULT_DOWNLOAD_CHOICES.bundle);

    if (!FORMAT_IDS.includes(format)) {
        return `?format= takes ${FORMAT_IDS.join(', ')}. It got "${format}".`;
    }

    if (bundle !== 'true' && bundle !== 'false') {
        return `?bundle= takes true or false. It got "${bundle}".`;
    }

    return { format, bundle: bundle === 'true' };
};

/** The preparing page's operation and rendering, or null when either is malformed. */
export const parsePreparingQuery = (
    query: Query,
): { operationId: string; rendering: FileRendering } | null => {
    const operationId = query.get('op');
    const rendering = parseRendering(query);

    return operationId && OPERATION_SHAPE.test(operationId) && typeof rendering !== 'string'
        ? { operationId, rendering }
        : null;
};

/** The door that serves the requested part of `share`, or the refusal to answer. */
export const selectShareDownload = ({
    share,
    query,
}: {
    share: Pick<SearchShare, 'id' | 'mode' | 'refs' | 'historical'>;
    query: Query;
}): ShareDownload => {
    const part = query.get('part');

    if (part === null && new Set(share.refs.map((ref) => ref.specId)).size > 1) {
        return refused(
            400,
            [
                'This share holds more than one dataset. Name one with ?part=:',
                '',
                ...shareDownloadLinks(share.id, share.refs, share.mode).flatMap(({ path, ref }) =>
                    ref ? [`${path}  ${ref.variableText ?? `Dataset ${ref.partIndex + 1}`}`] : [],
                ),
            ].join('\n'),
        );
    }

    if (part !== null && !PART_SHAPE.test(part)) {
        return refused(400, `?part= takes a part number, such as ?part=0. It got "${part}".`);
    }

    const ref =
        part === null
            ? share.refs[0]
            : share.refs.find((candidate) => candidate.partIndex === Number(part));

    if (!ref || !(share.historical ? DATASET_ID : SPEC_SHAPE).test(ref.specId)) {
        return refused(404, part === null ? 'This share holds no dataset.' : `No part ${part}.`);
    }

    if (share.mode === 'snapshot') {
        if (query.has('format') || query.has('bundle')) {
            return refused(
                400,
                'A snapshot link serves the file stored when it was shared, so it takes no format or bundle.',
            );
        }

        if (
            !ref.contentVersion ||
            !(share.historical ? VERSION_ID : VERSION_SHAPE).test(ref.contentVersion) ||
            (share.historical && ref.version && ref.version !== ref.contentVersion)
        ) {
            return refused(404, 'This share stored no version of the dataset.');
        }

        return {
            kind: 'snapshot',
            specId: ref.specId,
            contentVersion: ref.contentVersion,
            artifactDigest: ref.artifactDigest,
            path: `/api/datasets/${ref.specId}/${ref.contentVersion}`,
            ...(ref.version === ref.contentVersion ? { version: ref.version } : {}),
        };
    }

    const rendering = parseRendering(query);

    if (typeof rendering === 'string') {
        return refused(400, rendering);
    }

    const params = new URLSearchParams({
        format: rendering.format,
        bundle: String(rendering.bundle),
    });

    return {
        kind: 'live',
        specId: ref.specId,
        rendering,
        path: `/api/datasets/${ref.specId}?${params}`,
    };
};

/**
 * The `/v2` read of a snapshot download: the part's version and the digest
 * its capture stored, when the part was captured on the `/v2` version path
 * and `versions` (V2_VERSIONS_ENABLED) is on. Null otherwise, and the link
 * reads the v1 version door by the same digest (sharedSnapshotFile).
 */
export const versionSnapshot = (
    target: ShareDownload,
    versions: boolean,
): { specId: string; version: string; artifactDigest: string } | null =>
    versions && target.kind === 'snapshot' && target.version && target.artifactDigest
        ? { specId: target.specId, version: target.version, artifactDigest: target.artifactDigest }
        : null;

/** The reader a share download takes (shareDownloadReader). */
export type ShareDownloadReader =
    | { kind: 'live' }
    | { kind: 'snapshot' }
    | { kind: 'version'; specId: string; version: string; artifactDigest?: string; exact?: true }
    | { kind: 'latest'; specId: string; rendering: FileRendering }
    | { kind: 'refused'; status: number; message: string };

/**
 * The reader a share download takes, chosen by the format the share was
 * stored in, whatever the switches say now, since a stored share outlives
 * them. A v1 share (`identityVersion` absent) reads as it did before v2
 * search: a live part through the definition door (serveLiveDownload), a
 * snapshot part's version, by its digest first, through the v1 version door,
 * or on the `/v2` version path when it was captured there and `versions`
 * (V2_VERSIONS_ENABLED) is on (versionSnapshot). A v2 answer's share
 * (`identityVersion: 2`, versionShare.ts) reads the `/v2` version path: a
 * live part its dataset's latest version (serveLatestVersionDownload), a
 * snapshot part the version its capture kept (serveVersionDownload).
 */
export const shareDownloadReader = ({
    share,
    target,
    versions,
}: {
    share: Pick<SearchShare, 'identityVersion' | 'historical'>;
    target: Exclude<ShareDownload, { kind: 'refused' }>;
    versions: boolean;
}): ShareDownloadReader => {
    if (share.identityVersion === 2) {
        if (target.kind === 'live') {
            return { kind: 'latest', specId: target.specId, rendering: target.rendering };
        }

        if (share.historical) {
            return {
                kind: 'version',
                specId: target.specId,
                version: target.version ?? target.contentVersion,
                artifactDigest: target.artifactDigest ?? undefined,
                exact: true,
            };
        }

        return target.version && target.artifactDigest
            ? {
                  kind: 'version',
                  specId: target.specId,
                  version: target.version,
                  artifactDigest: target.artifactDigest,
              }
            : {
                  kind: 'refused',
                  status: 404,
                  message: 'This share stored no file of the dataset.',
              };
    }

    const onVersion = versionSnapshot(target, versions);

    if (onVersion) {
        return { kind: 'version', ...onVersion };
    }

    return { kind: target.kind };
};

type ListedFile = NonNullable<VersionLinkDocument['artifacts']>[number];

const withUrl = (manifest: { artifacts?: ListedFile[] } | null) =>
    (manifest?.artifacts ?? []).filter((artifact) => !!artifact.url);

/**
 * The listed file made with exactly `rendering` and no reshape, by its
 * stable link and digest, or null. A version manifest, and the manifest of a
 * finished operation, list every rendering stored for the version, so the
 * first bundle they list can be an xlsx or a column-enriched one.
 */
export const renderedFile = (
    manifest: { artifacts?: ListedFile[] } | null,
    rendering: FileRendering,
): { url: string; digest: string } | null => {
    const file = renderingArtifact(withUrl(manifest), rendering);

    return file?.url && file.artifact_digest
        ? { url: file.url, digest: file.artifact_digest }
        : null;
};

/** Counts one share download served by the version's CSV, because the version
 *  lists no file under the share's stored digest. */
const logDigestFallback = (spec: string, cv: string, digest: string): void =>
    console.warn('share-download: the stored digest is not listed, so the version CSV is served', {
        spec,
        cv,
        digest,
    });

/** The plain CSV of a `/v2` version, which the v1 version door lists in the
 *  `frame` layout, with every row of the version. A v1 version's bare CSV has
 *  another layout and can lack rows of the bundle its capture pinned, so it
 *  is none. */
const frameCsv = (manifest: { artifacts?: ListedFile[] }) =>
    renderedFile(
        {
            artifacts: manifest.artifacts
                ?.filter(({ rendering }) => rendering.layout === 'frame')
                .map((artifact) => ({
                    ...artifact,
                    rendering: { ...artifact.rendering, layout: undefined },
                })),
        },
        PLAIN_CSV,
    );

/**
 * The file a snapshot share serves from its version manifest. A share cites
 * the version, and its stored digest is the first choice of file: the one its
 * capture pinned. A rewrite of a `/v2` version's files gives its CSV another
 * digest, so a `/v2` version that lists no file under the stored one serves
 * its plain CSV (frameCsv, logDigestFallback). Any other version serves null
 * then. A share
 * stored before digests were kept serves the rendering its capture minted
 * (MINT_DEFAULT_RENDERING), or null when the version lists none.
 */
export const sharedSnapshotFile = (
    manifest: { artifacts?: ListedFile[] },
    {
        specId,
        contentVersion,
        artifactDigest,
    }: Pick<
        Extract<ShareDownload, { kind: 'snapshot' }>,
        'specId' | 'contentVersion' | 'artifactDigest'
    >,
): { url: string; digest: string } | null => {
    if (!artifactDigest) {
        return renderedFile(manifest, MINT_DEFAULT_RENDERING);
    }

    const pinned = manifest.artifacts?.find(
        (artifact) => artifact.artifact_digest === artifactDigest,
    );

    if (pinned) {
        return pinned.url ? { url: pinned.url, digest: artifactDigest } : null;
    }

    const csv = frameCsv(manifest);

    if (csv) {
        logDigestFallback(specId, contentVersion, artifactDigest);
    }

    return csv;
};

/** Whether the request's `Accept` lists `text/html`, as a browser's does. A
 *  browser can wait on the preparing page. */
export const acceptsHtml = (accept: string | null): boolean =>
    (accept ?? '').split(',').some((entry) => {
        const [type, ...params] = entry.split(';').map((part) => part.trim().toLowerCase());

        return type === 'text/html' && !params.some((param) => /^q=0(\.0*)?$/.test(param));
    });

/**
 * A per-instance cap on requests held open on the Datasets API: a live
 * door read (held up to DEFINITION_TIMEOUT_MS) or a server-side operation
 * poll (up to OPERATION_WAIT_MS). Cloud Run serves 80 requests per
 * instance, so a full cap leaves the rest free for other visitors.
 * `tryEnter` takes a slot and returns its release, or null when the cap is
 * reached.
 */
export const MAX_UPSTREAM_WAITS = 8;

export type WaitGate = { tryEnter(): (() => void) | null };

export const createWaitGate = (limit: number): WaitGate => {
    let held = 0;

    return {
        tryEnter: () => {
            if (held >= limit) {
                return null;
            }

            held += 1;
            let released = false;

            return () => {
                if (!released) {
                    released = true;
                    held -= 1;
                }
            };
        },
    };
};

// The definition door holds a request for up to its own 120 s before it
// answers; past that it would have answered 202.
const DEFINITION_TIMEOUT_MS = 130_000;
/** How long a code client is held while its file is prepared. */
export const OPERATION_WAIT_MS = 240_000;
// Each operations poll answers in milliseconds.
const POLL_TIMEOUT_MS = 20_000;
// When the door is busy and names no wait of its own, or the cap is full.
const BUSY_RETRY_AFTER_S = '30';
// When the file is still being prepared after OPERATION_WAIT_MS.
const PREPARING_RETRY_AFTER_S = '60';

const NOT_PREPARED = 'The dataset could not be prepared. Open the share to download it.';

/** What the route answers: a redirect, or a plain-text reply. */
export type DownloadAnswer =
    | { kind: 'redirect'; status: 302 | 303; location: string }
    | { kind: 'reply'; status: number; text: string; retryAfter?: string };

const reply = (status: number, text: string, retryAfter?: string): DownloadAnswer => ({
    kind: 'reply',
    status,
    text,
    ...(retryAfter ? { retryAfter } : {}),
});

// The definition door's refusals of the file asked for or of its size. The
// share's page draws its data without that file. Any other 400 or 422 refuses
// the dataset itself.
const FILE_REFUSALS: ReadonlySet<string> = new Set([
    'over_ceiling',
    'excel_limit',
    'excel_illegal_character',
    'parquet_size_bound',
]);

const OPEN_SHARE = 'Open the share to see its data and the files it offers.';

/** The API refuses to build the dataset, in any format. `reason` is the
 *  refusal's code, else its status. */
const refusedDataset = (status: number, reason: string | number, detail?: string): DownloadAnswer =>
    reply(status, `This data cannot be downloaded (${reason}).${detail ? ` ${detail}` : ''}`);

/** The answer when the data was withdrawn. The share's page shows none of it
 *  either, so it names no other way. */
const WITHDRAWN: DownloadAnswer = reply(410, WITHDRAWN_TEXT);

/** WITHDRAWN for a link to one stored version. */
const STORED_WITHDRAWN: DownloadAnswer = reply(410, THIS_VERSION_WITHDRAWN);

/** `answer` once `kept`, the pin or citation of the version it serves, is
 *  done, or `withdrawn` when that is refused because the data was withdrawn:
 *  storage refuses the file then too. */
const onceKept = async (
    kept: Promise<void>,
    answer: DownloadAnswer,
    withdrawn: DownloadAnswer,
): Promise<DownloadAnswer> => {
    try {
        await kept;
    } catch (error) {
        if (isWithdrawal(error)) {
            return error.message === THIS_VERSION_WITHDRAWN ? STORED_WITHDRAWN : withdrawn;
        }

        throw error;
    }

    return answer;
};

/** The answer once the client has gone, 499 (nginx's "client closed
 *  request"), which only the server's own log sees. */
export const CANCELLED: DownloadAnswer = reply(499, 'The request was cancelled.');

/** `signal`, if any, combined with a timeout of `ms`. */
const withTimeout = (signal: AbortSignal | undefined, ms: number): AbortSignal =>
    signal ? AbortSignal.any([signal, AbortSignal.timeout(ms)]) : AbortSignal.timeout(ms);

const busy = (retryAfter: string | null = null): DownloadAnswer =>
    reply(503, 'The Datasets API is busy. Try again shortly.', retryAfter ?? BUSY_RETRY_AFTER_S);

/** Pins the version a live link served, given its manifest and the digest
 *  of the file served. The route awaits it and logs a failure, except that
 *  withdrawn data rejects with its `withdrawal`. */
export type PinServed = (served: {
    manifest: VersionLinkDocument;
    specId: string;
    digest: string;
}) => Promise<void>;

type LiveDownload = {
    shareId: string;
    target: Extract<ShareDownload, { kind: 'live' }>;
    /** The request lists text/html (acceptsHtml). */
    html: boolean;
    base: string;
    gate: WaitGate;
    pin: PinServed;
    /** The request's own signal: a client that disconnects ends the wait
     *  and frees its slot of `gate`. */
    signal?: AbortSignal;
    fetchImpl?: typeof fetch;
    /** Test seams for the operation poll. */
    waitMs?: number;
    sleep?: (ms: number) => Promise<void>;
    now?: () => number;
};

/**
 * Reads a live share's definition door and answers with the file it lists:
 * 302 to the file's stable link, after `pin`. A 202 sends a browser to the preparing
 * page (303) and holds any other client while the route polls the operation
 * for up to OPERATION_WAIT_MS; past that, 503 with `Retry-After`, and a
 * retry finds the stored file. Each read holds a slot of `gate`, and a full
 * gate answers 503 at once. The door's own 400 and 422 pass on, 404 or 410
 * is not found, 429 or 503 is busy, and anything else is 502. Once `signal`
 * aborts, the read or poll stops, nothing is pinned or logged, and the
 * answer (CANCELLED) reaches no one.
 */
export const serveLiveDownload = async ({
    shareId,
    target,
    html,
    base,
    gate,
    pin,
    signal,
    fetchImpl = datasetsFetch,
    waitMs = OPERATION_WAIT_MS,
    sleep,
    now,
}: LiveDownload): Promise<DownloadAnswer> => {
    const release = gate.tryEnter();

    if (!release) {
        return busy();
    }

    const log = (message: string, fields: Record<string, unknown>) =>
        console.error(`share-download: ${message}`, {
            share: shareId,
            spec: target.specId,
            ...fields,
        });

    try {
        const res = await apisCall(fetchImpl, `${base}${target.path}`, {
            cache: 'no-store',
            signal: withTimeout(signal, DEFINITION_TIMEOUT_MS),
        }).catch((error: unknown) => {
            if (!signal?.aborted) {
                log('the definition door did not answer', { error: messageOf(error) });
            }

            return null;
        });
        const body: unknown = await res?.json().catch(() => null);

        if (signal?.aborted) {
            return CANCELLED;
        }

        if (!res) {
            return reply(502, NOT_PREPARED);
        }

        if (res.status === 202) {
            const operation = (body as Partial<OperationResource> | null)?.operation;
            const pollPath = operationPath(operation?.operation_id);

            if (operation && pollPath) {
                return html
                    ? {
                          kind: 'redirect',
                          status: 303,
                          location: preparingDownloadPath(
                              shareId,
                              operation.operation_id,
                              target.rendering,
                          ),
                      }
                    : await awaitOperation({
                          operation,
                          pollPath,
                          target,
                          base,
                          pin,
                          signal,
                          fetchImpl,
                          waitMs,
                          sleep,
                          now,
                          log,
                      });
            }
        }

        if (res.status === 200 && body) {
            const manifest = body as VersionLinkDocument;
            const file = storedDownload(manifest);

            if (file) {
                if (signal?.aborted) {
                    return CANCELLED;
                }

                return onceKept(
                    pin({ manifest, specId: target.specId, digest: file.digest }),
                    { kind: 'redirect', status: 302, location: artifactHref(file.url) },
                    WITHDRAWN,
                );
            }
        }

        return doorRefusal({ res, body, log });
    } finally {
        release();
    }
};

/** Polls a definition's operation to its manifest, then answers with the
 *  file of the rendering asked for. */
const awaitOperation = async ({
    operation,
    pollPath,
    target,
    base,
    pin,
    signal,
    fetchImpl,
    waitMs,
    sleep,
    now,
    log,
}: {
    operation: OperationResource['operation'];
    /** `operationPath` of the operation's checked id. */
    pollPath: string;
    target: Extract<ShareDownload, { kind: 'live' }>;
    base: string;
    pin: PinServed;
    signal: AbortSignal | undefined;
    fetchImpl: typeof fetch;
    waitMs: number;
    sleep?: (ms: number) => Promise<void>;
    now?: () => number;
    log: (message: string, fields: Record<string, unknown>) => void;
}): Promise<DownloadAnswer> => {
    // Every poll reads the operation by its checked id. The poll path a
    // response names is ignored.
    const pollUrl = `${base}${pollPath}`;
    let manifest: VersionLinkDocument | null;

    try {
        manifest = await pollOperation(
            { ...operation, poll: pollUrl },
            {
                fetchImpl: (_path, attempt) =>
                    apisCall(fetchImpl, pollUrl, {
                        cache: 'no-store',
                        signal: withTimeout(attempt, POLL_TIMEOUT_MS),
                    }),
                deadlineMs: waitMs,
                ...(signal ? { signal } : {}),
                ...(sleep ? { sleep } : {}),
                ...(now ? { now } : {}),
            },
        );
    } catch (error) {
        if (signal?.aborted) {
            return CANCELLED;
        }

        const { code, status } = error as { code?: unknown; status?: unknown };

        if (code === OPERATION_DEADLINE) {
            return reply(
                503,
                'The dataset is still being prepared. Try again in a minute, when the file will be ready.',
                PREPARING_RETRY_AFTER_S,
            );
        }

        if (isWithdrawal(error)) {
            return WITHDRAWN;
        }

        if (status === 503) {
            return busy();
        }

        log('the operation failed', {
            operation: operation.operation_id,
            error: messageOf(error),
            code,
        });

        return reply(502, NOT_PREPARED);
    }

    const file = renderedFile(manifest, target.rendering);

    if (!manifest || !file) {
        log('the finished operation listed no file', { operation: operation.operation_id });

        return reply(502, NOT_PREPARED);
    }

    return onceKept(
        pin({ manifest, specId: target.specId, digest: file.digest }),
        { kind: 'redirect', status: 302, location: artifactHref(file.url) },
        WITHDRAWN,
    );
};

// A version's facts (route 10) answer in seconds, and a file link (route
// 11) answers its 302 at once.
const VERSION_READ_TIMEOUT_MS = 20_000;
const FILE_PENDING = 'The file is still being written. Try again in a minute.';
const NO_VERSION = 'No such version.';
// How long a live link waits on a build of the latest version, inside one
// request, as a share's capture does.
const LATEST_VERSION_DEADLINE_MS = 50_000;

type VersionRead = (path: string, init?: RequestInit) => Promise<Response | null>;

const versionReader =
    (
        base: string,
        signal: AbortSignal | undefined,
        fetchImpl: typeof fetch,
        log: (message: string, fields: Record<string, unknown>) => void,
    ): VersionRead =>
    (path, init = {}) =>
        apisCall(fetchImpl, `${base}${path}`, {
            cache: 'no-store',
            signal: withTimeout(signal, VERSION_READ_TIMEOUT_MS),
            ...init,
        }).catch((error: unknown) => {
            log('the version path did not answer', { path, error: messageOf(error) });

            return null;
        });

/** The 302 to storage of a ready `file`, read from its data link (route 11)
 *  without following it, or `withdrawn` when the link says the data was. */
const serveFileLink = async ({
    file,
    read,
    withdrawn,
    log,
}: {
    file: VersionFile;
    read: VersionRead;
    withdrawn: DownloadAnswer;
    log: (message: string, fields: Record<string, unknown>) => void;
}): Promise<DownloadAnswer> => {
    const dataRes = await read(file.href, { redirect: 'manual' });
    const location = dataRes?.headers.get('location');

    if (dataRes && dataRes.status >= 300 && dataRes.status < 400 && location) {
        return { kind: 'redirect', status: 302, location };
    }

    if (dataRes?.status === 503) {
        return reply(503, FILE_PENDING, dataRes.headers.get('Retry-After') ?? BUSY_RETRY_AFTER_S);
    }

    if (dataRes?.status === 404 || dataRes?.status === 410) {
        return isWithdrawnVersion(await dataRes.json().catch(() => null))
            ? withdrawn
            : reply(404, NO_VERSION);
    }

    log('the file link failed', { status: dataRes?.status ?? 'unreachable' });

    return reply(502, NOT_PREPARED);
};

/** Whether route 11 answered that a file will never be written: the problem of
 *  the job that failed for good. A problem whose action is `retry` is a file to
 *  wait for or a brief fault, and a 404 or 410 speaks of the version. */
const failedForGood = async (answer: Response | null): Promise<boolean> => {
    if (!answer || answer.status < 400 || [404, 410].includes(answer.status)) {
        return false;
    }

    const body: unknown = await answer
        .clone()
        .json()
        .catch(() => null);

    return isProblem(body) && body.action !== 'retry';
};

/** Keeps the version link printed in a bundle before its file is delivered. */
type CiteBundle = (specId: string, version: string, csvDigest: string) => Promise<void>;

const citeBundleBeforeRedirect = async (
    answer: DownloadAnswer,
    cite: CiteBundle | undefined,
    format: string,
    facts: { files?: Record<string, VersionFile> },
    specId: string,
    version: string,
    withdrawn: DownloadAnswer,
): Promise<DownloadAnswer> => {
    if (answer.kind === 'redirect' && format === 'bundle' && cite) {
        const digest = keepDigest(facts);

        if (!digest) {
            return reply(502, NOT_PREPARED);
        }

        return onceKept(cite(specId, version, digest), answer, withdrawn);
    }

    return answer;
};

/**
 * Serves a snapshot part on the `/v2` version path: reads the version's
 * facts (route 10), takes its CSV bundle through fileFor, and reads that
 * file's link (route 11) without following it, answering its 302 to storage
 * as a 302. The bundle zips the version's own CSV with its README, sources
 * and citation, so it holds the rows captured. A version kept from a pinned
 * frame makes no bundle, and a bundle listed with no wait can have failed for
 * good, which its link says (failedForGood). Either serves the file whose
 * `sha256:<sha256>` is the part's stored `artifactDigest` (the CSV its capture
 * kept, see captureVersion), or its CSV when a rewrite gave that another
 * digest (logDigestFallback). A v1 capture's
 * `content_version` reads the same way: the id map answers 308 to its kept
 * version, which `fetch` follows. A file not written yet (a facts entry
 * marked pending, or route 11's 503 `file_pending`) answers 503 with route
 * 11's `Retry-After`, else BUSY_RETRY_AFTER_S. A withdrawn version answers
 * 410, and an expired or unknown one is not found. Facts that list neither the digest nor a
 * CSV, or list the digest with no link, and any other failure, answer 502.
 */
export const serveVersionDownload = async ({
    base,
    specId,
    version,
    artifactDigest,
    csvOnly = false,
    exact = false,
    signal,
    cite,
    fetchImpl = datasetsFetch,
    readReference,
}: {
    base: string;
    specId: string;
    version: string;
    artifactDigest?: string;
    csvOnly?: boolean;
    exact?: boolean;
    signal?: AbortSignal;
    cite?: CiteBundle;
    fetchImpl?: typeof fetch;
    readReference?: SavedCalculationRead;
}): Promise<DownloadAnswer> => {
    const log = (message: string, fields: Record<string, unknown>) =>
        console.error(`share-download: ${message}`, { spec: specId, cv: version, ...fields });
    const read = versionReader(base, signal, fetchImpl, log);

    const pair = { dataset: specId, version };
    const deadline = exact ? withTimeout(signal, VERSION_READ_TIMEOUT_MS) : undefined;
    const pinned = deadline
        ? await readPinnedVersion(
              pair,
              base,
              (path, init) => read(path, { ...init, signal: deadline }),
              readReference && ((pair) => readReference(pair, deadline)),
          )
        : null;
    const factsRes =
        pinned?.kind === 'refusal'
            ? pinned.response
            : exact
              ? null
              : await read(pinnedVersionPath(pair));
    if (factsRes?.status === 404 || factsRes?.status === 410) {
        return isWithdrawnVersion(await factsRes.json().catch(() => null))
            ? STORED_WITHDRAWN
            : reply(404, NO_VERSION);
    }
    const canonical = pinned?.kind === 'facts' ? pinned.pair : pair;
    const facts = (
        pinned?.kind === 'facts'
            ? pinned.body
            : factsRes?.ok
              ? await factsRes.json().catch(() => null)
              : null
    ) as { files?: Record<string, VersionFile> } | null;

    if (pinned?.kind === 'invalid') return reply(404, 'The saved version could not be verified.');

    if (!facts) {
        log('the version facts read failed', { status: factsRes?.status ?? 'unreachable' });

        return reply(502, NOT_PREPARED);
    }

    const unlisted =
        !!artifactDigest &&
        !Object.values(facts.files ?? {}).some(
            ({ sha256 }) => !!sha256 && `sha256:${sha256}` === artifactDigest,
        );
    const bundle = fileFor({ format: 'csv', bundle: true }, facts);
    const fileRead: VersionRead = async (path, init) => {
        if (!exact) return read(path, init);

        const prefix = `${pinnedVersionPath(canonical)}/data?format=`;
        if (!path.startsWith(prefix) || !/^[a-z]+$/.test(path.slice(prefix.length))) return null;

        const answer = await read(path, {
            ...init,
            redirect: 'manual',
            ...(deadline && specId.startsWith('ops_') && { signal: deadline }),
        });
        if (answer && answer.status >= 300 && answer.status < 400) {
            const location = answer.headers.get('location');
            const storage = location === null ? null : URL.parse(location);
            if (
                answer.redirected ||
                answer.status !== 302 ||
                storage?.protocol !== 'https:' ||
                storage.origin === new URL(base).origin ||
                storage.username ||
                storage.password
            ) {
                await answer.body?.cancel();
                return null;
            }
        }

        return answer;
    };
    const serve = async (file: VersionFile, name: string, readFile: VersionRead = fileRead) =>
        citeBundleBeforeRedirect(
            await serveFileLink({ file, read: readFile, withdrawn: STORED_WITHDRAWN, log }),
            cite,
            name,
            facts,
            canonical.dataset,
            canonical.version,
            STORED_WITHDRAWN,
        );

    const csv = artifactDigest && !unlisted ? { digest: artifactDigest } : PLAIN_CSV;
    if (csvOnly) {
        const file = fileFor(PLAIN_CSV, facts);

        if (file.kind === 'pending') return reply(503, FILE_PENDING, file.retryAfter);
        if (file.kind === 'absent') return reply(502, NOT_PREPARED);
        if (artifactDigest && artifactDigest !== keepDigest(facts)) {
            logDigestFallback(specId, version, artifactDigest);
        }

        return serve(file.file, file.name);
    }

    // The facts name no wait for a bundle that no job is writing, so its own
    // link says whether one will be written.
    const listed = facts.files?.bundle;
    const unscheduled =
        bundle.kind === 'pending' && listed?.href && listed.ready_in === undefined ? listed : null;

    if (unscheduled) {
        const answer = await fileRead(unscheduled.href, { redirect: 'manual' });

        if (!(await failedForGood(answer))) {
            return serve(unscheduled, bundle.name, async () => answer);
        }

        log('the bundle failed for good, so the version CSV is served', {});
    }

    const found =
        unscheduled || (bundle.kind === 'absent' && (artifactDigest || exact))
            ? fileFor(csv, facts)
            : bundle;

    if (found.kind === 'absent') {
        log(
            artifactDigest
                ? 'the version facts list no file to serve for the stored digest'
                : 'the version facts list no bundle',
            { digest: artifactDigest },
        );

        return reply(502, NOT_PREPARED);
    }

    if (found.kind === 'pending') {
        return reply(503, FILE_PENDING, found.retryAfter);
    }

    if (unlisted && found !== bundle) {
        logDigestFallback(specId, version, artifactDigest);
    }

    return serve(found.file, found.name);
};

/**
 * Serves a live part on the `/v2` version path, while V2_SEARCH_ENABLED is
 * on: requests the dataset's latest version (route 8, following a build's
 * job; a v1 id answers 308 to its identity version 2 dataset), takes the
 * file the link's `format` and `bundle` name through fileFor, and answers
 * its route 11 302 as a 302. A file not written yet answers 503 with its
 * wait, and one the version cannot make 422. A refusal of route 8 answers as
 * the definition door's does, except that no 400 or 422 of it sends the reader
 * to the share. A file the version cannot make does, and so does a request
 * that got no answer or failed in any other way (NOT_PREPARED). The read holds a slot of `gate`, the cap the
 * definition door's waits share (serveLiveDownload), and a full gate answers
 * 503 at once.
 */
export const serveLatestVersionDownload = async ({
    base,
    specId,
    rendering,
    signal,
    gate,
    cite,
    fetchImpl = datasetsFetch,
    deadlineMs = LATEST_VERSION_DEADLINE_MS,
}: {
    base: string;
    specId: string;
    rendering: FileRendering;
    signal?: AbortSignal;
    gate: WaitGate;
    cite?: CiteBundle;
    fetchImpl?: typeof fetch;
    deadlineMs?: number;
}): Promise<DownloadAnswer> => {
    const release = gate.tryEnter();

    if (!release) {
        return busy();
    }

    try {
        return await serveLatestVersion({
            base,
            specId,
            rendering,
            signal,
            cite,
            fetchImpl,
            deadlineMs,
        });
    } finally {
        release();
    }
};

const serveLatestVersion = async ({
    base,
    specId,
    rendering,
    signal,
    cite,
    fetchImpl,
    deadlineMs,
}: {
    base: string;
    specId: string;
    rendering: FileRendering;
    signal: AbortSignal | undefined;
    cite?: CiteBundle;
    fetchImpl: typeof fetch;
    deadlineMs: number;
}): Promise<DownloadAnswer> => {
    const log = (message: string, fields: Record<string, unknown>) =>
        console.error(`share-download: ${message}`, { spec: specId, ...fields });
    let facts: VersionFacts;

    try {
        facts = await requestVersionFacts(specId, { base, signal, fetchImpl, deadlineMs });
    } catch (error) {
        const refused = error as Partial<VersionPathError>;

        if (typeof refused.status !== 'number') {
            log('the version request did not answer', { error: messageOf(error) });

            return reply(502, NOT_PREPARED);
        }

        if (isWithdrawal(error)) {
            return WITHDRAWN;
        }

        if (refused.status === 404 || refused.status === 410) {
            return reply(404, 'The Datasets API does not serve this dataset.');
        }

        if (refused.status === 429 || refused.status === 503) {
            return busy();
        }

        if (refused.status === 400 || refused.status === 422) {
            // A live share's page makes this same request, so every refusal of
            // it, one for size included, meets the reader there too.
            return refusedDataset(
                refused.status,
                refused.code ?? refused.status,
                refused.problem?.detail,
            );
        }

        log('the version request failed', { status: refused.status, code: refused.code });

        return reply(502, NOT_PREPARED);
    }

    const found = fileFor({ format: rendering.format, bundle: rendering.bundle }, facts);

    if (found.kind === 'absent') {
        return reply(
            422,
            `The Datasets API cannot build this file (format_unavailable). ${OPEN_SHARE}`,
        );
    }

    if (found.kind === 'pending') {
        return reply(503, FILE_PENDING, found.retryAfter);
    }

    const answer = await serveFileLink({
        file: found.file,
        read: versionReader(base, signal, fetchImpl, log),
        withdrawn: WITHDRAWN,
        log,
    });

    return citeBundleBeforeRedirect(
        answer,
        cite,
        found.name,
        facts,
        facts.dataset.id,
        facts.id,
        WITHDRAWN,
    );
};

/** The answer to a definition door response that carried no file. */
const doorRefusal = ({
    res,
    body,
    log,
}: {
    res: Response;
    body: unknown;
    log: (message: string, fields: Record<string, unknown>) => void;
}): DownloadAnswer => {
    const problem = body as Partial<ProblemDetails> | null;

    if (isWithdrawnRefusal(body)) {
        return WITHDRAWN;
    }

    if (res.status === 404 || res.status === 410) {
        return reply(404, 'The Datasets API does not serve this dataset.');
    }

    if (res.status === 400 || res.status === 422) {
        const { code, detail } = problem ?? {};

        return code && FILE_REFUSALS.has(code)
            ? reply(
                  res.status,
                  `The Datasets API cannot build this file (${code}).${detail ? ` ${detail}` : ''} ${OPEN_SHARE}`,
              )
            : refusedDataset(res.status, code ?? res.status, detail);
    }

    if (res.status === 429 || res.status === 503) {
        return busy(res.headers.get('Retry-After'));
    }

    log('the definition door failed', { status: res.status, code: problem?.code });

    return reply(502, NOT_PREPARED);
};

const messageOf = (error: unknown): string =>
    error instanceof Error ? error.message : String(error);
