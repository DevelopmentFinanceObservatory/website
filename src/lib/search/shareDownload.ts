/**
 * Picks the part and file that `/s/<id>/download` serves, and reads the file through `/v2`.
 * Every link is a path on the site: a Cloud Run request has the container's bind address as its
 * origin, so a host read from the request would send the reader nowhere.
 * No DOM, database or path-alias dependency, so `node --test` imports this module directly.
 */

import { apisCall, namingCaller } from '../apis/call.ts';
import { asRecord } from '../asRecord.ts';

import { datasetsFetch } from './datasetsFetch.ts';
import { DEFAULT_DOWNLOAD_CHOICES } from './downloadOptions.ts';
import { DATASET_FORMATS, type DatasetFormat } from './searchClient.ts';
import type { SearchShare, SearchShareRef } from './searchShare';
import type { FileResult, HistoricalVersion } from './storedFile.ts';
import { isProblem } from './v2/problem.ts';
import { SPEC_SHAPE, VERSION_SHAPE } from './versionLink.ts';
import {
    fileFor,
    keepDigest,
    requestVersionFacts,
    type VersionFacts,
    type VersionFile,
    type VersionPathError,
    OVER_ANONYMOUS_CAP,
} from './versionRequest.ts';
import {
    isWithdrawal,
    isWithdrawnVersion,
    THIS_VERSION_REPLACED,
    THIS_VERSION_WITHDRAWN,
    versionReplacement,
    WITHDRAWN_TEXT,
    type VersionReplacement,
} from './withdrawn.ts';

export type FileRendering = { format: DatasetFormat; bundle: boolean };

export type ShareDownload =
    | { kind: 'live'; specId: string; rendering: FileRendering }
    | {
          kind: 'snapshot';
          specId: string;
          contentVersion: string;
          artifactDigest: string | null;
          version?: string;
      }
    | { kind: 'refused'; status: 400 | 404 | 410; message: string };

type Query = { get(name: string): string | null; has(name: string): boolean };

const PLAIN_CSV: FileRendering = { format: 'csv', bundle: false };
const BUNDLED_CSV: FileRendering = { format: 'csv', bundle: true };
const PART_SHAPE = /^\d+$/;

const refused = (status: 400 | 404 | 410, message: string): ShareDownload => ({
    kind: 'refused',
    status,
    message,
});

const sharePath = (id: string): string => `/s/${encodeURIComponent(id)}`;

type DownloadPart = Pick<SearchShareRef, 'partIndex' | 'specId'> &
    Partial<Pick<SearchShareRef, 'contentVersion' | 'artifactDigest'>>;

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

export const shareDownloadText = (id: string, text: string, successor?: string): string =>
    `${text}${successor ? `\n\nThe replacement version: ${successor}` : ''}\n\nThe share: ${sharePath(id)}\n`;

const parseRendering = (query: Query): FileRendering | string => {
    const asked = query.get('format') ?? DEFAULT_DOWNLOAD_CHOICES.format;
    const format = DATASET_FORMATS.find(({ id }) => id === asked)?.id;
    const bundle = query.get('bundle') ?? String(DEFAULT_DOWNLOAD_CHOICES.bundle);

    if (!format) {
        return `?format= takes ${DATASET_FORMATS.map(({ id }) => id).join(', ')}. It got "${asked}".`;
    }

    if (bundle !== 'true' && bundle !== 'false') {
        return `?bundle= takes true or false. It got "${bundle}".`;
    }

    return { format, bundle: bundle === 'true' };
};

export const selectShareDownload = ({
    share,
    query,
}: {
    share: Pick<SearchShare, 'id' | 'mode' | 'refs' | 'withdrawnParts'>;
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

    if (
        share.withdrawnParts?.length &&
        (part === null ? !share.refs.length : share.withdrawnParts.includes(Number(part)))
    ) {
        return refused(410, THIS_VERSION_WITHDRAWN);
    }

    const ref =
        part === null
            ? share.refs[0]
            : share.refs.find((candidate) => candidate.partIndex === Number(part));

    if (!ref || !SPEC_SHAPE.test(ref.specId)) {
        return refused(404, part === null ? 'This share holds no dataset.' : `No part ${part}.`);
    }

    if (share.mode === 'snapshot') {
        if (query.has('format') || query.has('bundle')) {
            return refused(
                400,
                'A snapshot link serves the file stored when it was shared, so it takes no format or bundle.',
            );
        }

        if (!ref.contentVersion || !VERSION_SHAPE.test(ref.contentVersion)) {
            return refused(404, 'This share stored no version of the dataset.');
        }

        return {
            kind: 'snapshot',
            specId: ref.specId,
            contentVersion: ref.contentVersion,
            artifactDigest: ref.artifactDigest,
            ...(ref.version === ref.contentVersion ? { version: ref.version } : {}),
        };
    }

    const rendering = parseRendering(query);

    if (typeof rendering === 'string') {
        return refused(400, rendering);
    }

    return { kind: 'live', specId: ref.specId, rendering };
};

export type ShareDownloadReader =
    | { kind: 'version'; specId: string; version: string; artifactDigest: string }
    | { kind: 'legacy-version'; specId: string; version: string }
    | { kind: 'latest'; specId: string; rendering: FileRendering }
    | { kind: 'refused'; status: number; message: string };

/** A live part reads its dataset's latest version, and a snapshot part the version its capture
 *  kept. Only a v1 share (`identityVersion` absent) may have a version with no digest. */
export const shareDownloadReader = ({
    share,
    target,
}: {
    share: Pick<SearchShare, 'identityVersion'>;
    target: Exclude<ShareDownload, { kind: 'refused' }>;
}): ShareDownloadReader => {
    const { specId } = target;

    if (target.kind === 'live') {
        return { kind: 'latest', specId, rendering: target.rendering };
    }

    const v1 = share.identityVersion !== 2;
    const version = v1 ? target.contentVersion : target.version;

    if (version && target.artifactDigest) {
        return { kind: 'version', specId, version, artifactDigest: target.artifactDigest };
    }

    return v1
        ? { kind: 'legacy-version', specId, version: target.contentVersion }
        : { kind: 'refused', status: 404, message: 'This share stored no file of the dataset.' };
};

/** Caps the requests one instance leaves open while the API builds a latest version. Cloud Run
 *  serves 80 requests per instance, so a full cap leaves the rest for other visitors. */
export const MAX_UPSTREAM_WAITS = 8;

type WaitGate = { tryEnter(): (() => void) | null };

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

const BUSY_RETRY_AFTER_S = '30';

const NOT_PREPARED = 'The dataset could not be prepared. Open the share to download it.';

export type DownloadAnswer =
    | { kind: 'redirect'; status: 302 | 303; location: string }
    | {
          kind: 'reply';
          status: number;
          text: string;
          retryAfter?: string;
          code?: VersionReplacement['code'] | CallerRefusalCode;
          cause?: string;
          next?: VersionReplacement['next'];
      };

type CallerRefusalCode = 'rate_limited' | 'allowance_exhausted' | 'unauthenticated';

const reply = (status: number, text: string, retryAfter?: string): DownloadAnswer => ({
    kind: 'reply',
    status,
    text,
    ...(retryAfter ? { retryAfter } : {}),
});

const OPEN_SHARE = 'Open the share to see its data and the files it offers.';

const refusedDataset = (status: number, reason: string | number, detail?: string): DownloadAnswer =>
    reply(status, `This data cannot be downloaded (${reason}).${detail ? ` ${detail}` : ''}`);

/** The share's page shows none of the withdrawn data either, so the answer names no other way. */
const WITHDRAWN: DownloadAnswer = reply(410, WITHDRAWN_TEXT);

const STORED_WITHDRAWN: DownloadAnswer = reply(410, THIS_VERSION_WITHDRAWN);

type Log = (message: string, fields: Record<string, unknown>) => void;

const notCited = (log: Log, code: string): void => log('the version was not cited', { code });

/** `answer` once the version it serves is cited, or `withdrawn` when the citation is refused
 *  because the data was withdrawn, since storage then refuses the file too. Any other failure is
 *  logged and the file is served, though its version link may expire. */
const onceKept = async (
    kept: Promise<void>,
    answer: DownloadAnswer,
    withdrawn: DownloadAnswer,
    log: Log,
): Promise<DownloadAnswer> => {
    try {
        await kept;
    } catch (error) {
        if (isWithdrawal(error)) {
            return error.message === THIS_VERSION_WITHDRAWN ? STORED_WITHDRAWN : withdrawn;
        }

        // Another error's message can quote a credential, so only its name is logged.
        const { message, name } = error instanceof Error ? error : new Error();

        notCited(log, /^[a-z]+(?:_[a-z]+)+$/.test(message) ? message : name);
    }

    return answer;
};

const withTimeout = (signal: AbortSignal | undefined, ms: number): AbortSignal =>
    signal ? AbortSignal.any([signal, AbortSignal.timeout(ms)]) : AbortSignal.timeout(ms);

const busy = (): DownloadAnswer =>
    reply(503, 'The Datasets API is busy. Try again shortly.', BUSY_RETRY_AFTER_S);

/** A 429 of the visitor's allowance, or the 401 of a build too large for a visitor who is not
 *  signed in. Null for any other refusal, including a 401 of the site's credentials. */
const callerRefusal = (
    status: number,
    body: unknown,
    retryAfterHeader?: string | null,
): DownloadAnswer | null => {
    const { code, cause, retry_after: wait } = asRecord(body) ?? {};

    if (status === 401 && cause === OVER_ANONYMOUS_CAP) {
        return {
            kind: 'reply',
            status,
            text: 'This file is too large to build without signing in. Sign in, then open this link again.',
            code: 'unauthenticated',
            cause,
        };
    }

    if (status !== 429) return null;

    const daily = code === 'allowance_exhausted';
    const retryAfter = retryAfterHeader ?? (typeof wait === 'number' ? String(wait) : undefined);

    return {
        kind: 'reply',
        status,
        text: daily
            ? 'The daily download allowance is used up. Try again tomorrow.'
            : 'Too many requests. Try again shortly.',
        code: daily ? 'allowance_exhausted' : 'rate_limited',
        ...(retryAfter && { retryAfter }),
    };
};

const VERSION_READ_TIMEOUT_MS = 20_000;
const FILE_PENDING = 'The file is still being written. Try again in a minute.';
const NO_VERSION = 'No such version.';
const NO_FORMAT = 'This version has no file in this format. Choose another format.';
const LATEST_VERSION_DEADLINE_MS = 50_000;

type CallerFetch = (url: string, init?: RequestInit) => Promise<Response>;

const callerFetch = (
    fetchImpl: typeof fetch,
    nameCaller: ((headers: Headers) => void) | undefined,
): CallerFetch => (nameCaller ? namingCaller(fetchImpl, nameCaller) : fetchImpl);

type VersionRead = (path: string, init?: RequestInit) => Promise<Response | null>;

const versionReader =
    (
        base: string,
        signal: AbortSignal | undefined,
        fetchImpl: CallerFetch,
        log: Log,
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

/** Reads the data link without following it, and answers its 302 to storage. */
const serveFileLink = async ({
    file,
    read,
    withdrawn,
    log,
}: {
    file: VersionFile;
    read: VersionRead;
    withdrawn: DownloadAnswer;
    log: Log;
}): Promise<DownloadAnswer> => {
    const dataRes = await read(file.href, { redirect: 'manual' });
    const location = dataRes?.headers.get('location');

    if (dataRes && dataRes.status >= 300 && dataRes.status < 400 && location) {
        return { kind: 'redirect', status: 302, location };
    }

    if (dataRes?.status === 503) {
        return reply(503, FILE_PENDING, dataRes.headers.get('Retry-After') ?? BUSY_RETRY_AFTER_S);
    }

    if (dataRes?.status === 422) return reply(422, NO_FORMAT);

    if (dataRes?.status === 404 || dataRes?.status === 410) {
        const body: unknown = await dataRes.json().catch(() => null);
        const replacement = dataRes.status === 410 && versionReplacement(body);
        if (replacement)
            return { kind: 'reply', status: 410, text: THIS_VERSION_REPLACED, ...replacement };

        return isWithdrawnVersion(body) ? withdrawn : reply(404, NO_VERSION);
    }

    const refused =
        dataRes &&
        callerRefusal(
            dataRes.status,
            await dataRes.json().catch(() => null),
            dataRes.headers.get('Retry-After'),
        );

    if (refused) return refused;

    log('the file link failed', { status: dataRes?.status ?? 'unreachable' });

    return reply(502, NOT_PREPARED);
};

type CiteBundle = (specId: string, version: string, csvDigest: string) => Promise<void>;

const citeBundleBeforeRedirect = async (
    answer: DownloadAnswer,
    cite: CiteBundle | undefined,
    format: string,
    facts: { files?: Record<string, VersionFile> },
    specId: string,
    version: string,
    withdrawn: DownloadAnswer,
    log: Log,
): Promise<DownloadAnswer> => {
    if (answer.kind === 'redirect' && format === 'bundle' && cite) {
        const digest = keepDigest(facts);

        if (!digest) {
            notCited(log, 'no_csv_digest');

            return answer;
        }

        return onceKept(cite(specId, version, digest), answer, withdrawn, log);
    }

    return answer;
};

/** Serves a stored version's file. A snapshot with a captured digest takes the bundle only when its
 *  CSV matches, or else the exact artifact. Nothing stands in for a file named by `rendering`. */
export const serveVersionDownload = async ({
    base,
    specId,
    version,
    rendering = BUNDLED_CSV,
    artifactDigest,
    exactFile,
    archivedVersionFile,
    signal,
    cite,
    nameCaller,
    fetchImpl = datasetsFetch,
}: {
    base: string;
    specId: string;
    version: string;
    rendering?: FileRendering;
    artifactDigest?: string;
    exactFile?: (
        target: HistoricalVersion & { digest: string },
        signal?: AbortSignal,
    ) => Promise<FileResult>;
    archivedVersionFile?: (target: HistoricalVersion, signal?: AbortSignal) => Promise<FileResult>;
    signal?: AbortSignal;
    cite?: CiteBundle;
    /** Names the end caller on every read (`endCallerOf` in versionShare.ts). */
    nameCaller?: (headers: Headers) => void;
    fetchImpl?: typeof fetch;
}): Promise<DownloadAnswer> => {
    const log = (message: string, fields: Record<string, unknown>) =>
        console.error(`share-download: ${message}`, { spec: specId, cv: version, ...fields });
    const read = versionReader(base, signal, callerFetch(fetchImpl, nameCaller), log);
    const target = { specId, contentVersion: version };
    const fromArchive = (result: FileResult): DownloadAnswer =>
        'url' in result
            ? { kind: 'redirect', status: 302, location: result.url }
            : {
                  kind: 'reply',
                  status: result.status,
                  text: result.message,
                  ...(result.code && { code: result.code }),
                  ...(result.next && { next: result.next }),
              };

    const archivedFile = async (digest: string): Promise<DownloadAnswer> =>
        exactFile
            ? fromArchive(await exactFile({ ...target, digest }, signal))
            : reply(404, NO_VERSION);

    const factsPath = `/v2/datasets/${encodeURIComponent(specId)}/versions/${encodeURIComponent(version)}`;
    const factsRes = await read(factsPath);

    if (factsRes?.status === 404 || factsRes?.status === 410) {
        const problem = await factsRes.json().catch(() => null);
        const replacement = factsRes.status === 410 && versionReplacement(problem);
        if (replacement)
            return { kind: 'reply', status: 410, text: THIS_VERSION_REPLACED, ...replacement };
        if (isWithdrawnVersion(problem)) return STORED_WITHDRAWN;

        // The archive can have the exact bytes of an old version that `/v2` does not map.
        if (factsRes.status === 404 && problem?.code === 'version_unknown') {
            if (artifactDigest) return archivedFile(artifactDigest);
            // A fetch that follows a mapped version manually leaves `Response.redirected` false, so
            // the final URL is compared too.
            if (
                archivedVersionFile &&
                isProblem(problem) &&
                !factsRes.redirected &&
                (!factsRes.url || factsRes.url === new URL(`${base}${factsPath}`).href)
            ) {
                return fromArchive(await archivedVersionFile(target, signal));
            }
        }
        return reply(404, NO_VERSION);
    }

    const refused =
        factsRes &&
        !factsRes.ok &&
        callerRefusal(
            factsRes.status,
            await factsRes.json().catch(() => null),
            factsRes.headers.get('Retry-After'),
        );

    if (refused) return refused;

    const facts = factsRes?.ok
        ? ((await factsRes.json().catch(() => null)) as Pick<
              VersionFacts,
              'id' | 'dataset' | 'files'
          > | null)
        : null;

    if (!facts) {
        log('the version facts read failed', { status: factsRes?.status ?? 'unreachable' });

        return reply(502, NOT_PREPARED);
    }

    const chosen = fileFor(rendering, facts);
    const serve = async (file: VersionFile, name: string) =>
        citeBundleBeforeRedirect(
            await serveFileLink({ file, read, withdrawn: STORED_WITHDRAWN, log }),
            cite,
            name,
            facts,
            specId,
            version,
            STORED_WITHDRAWN,
            log,
        );

    if (artifactDigest) {
        const digest = artifactDigest.startsWith('sha256:')
            ? artifactDigest
            : `sha256:${artifactDigest}`;
        const captured = fileFor({ digest }, facts);
        if (captured.kind === 'absent') return archivedFile(artifactDigest);
        if (captured.kind === 'pending') return reply(503, FILE_PENDING, captured.retryAfter);
        if (digest !== keepDigest(facts) || chosen.kind === 'absent') {
            return serve(captured.file, captured.name);
        }
    }

    // Only the link can say whether a pending file with no estimated wait can be served.
    if (chosen.kind === 'pending' && chosen.file.href && chosen.file.ready_in === undefined) {
        return serve(chosen.file, chosen.name);
    }
    if (chosen.kind === 'pending') return reply(503, FILE_PENDING, chosen.retryAfter);
    if (chosen.kind === 'absent') {
        if (chosen.name !== 'bundle') return reply(422, NO_FORMAT);

        // Without a capture digest, the exact version read fixes the CSV, including for a legacy
        // pair the API redirects to an exact kept version.
        const dataset = facts.dataset?.id;
        if (
            typeof dataset === 'string' &&
            SPEC_SHAPE.test(dataset) &&
            typeof facts.id === 'string' &&
            VERSION_SHAPE.test(facts.id)
        ) {
            const canonicalPath = `/v2/datasets/${dataset}/versions/${facts.id}`;
            const sameVersion = factsRes?.url
                ? factsRes.url === new URL(`${base}${canonicalPath}`).href
                : canonicalPath === factsPath;
            if (sameVersion && facts.files?.csv?.href === `${canonicalPath}/data?format=csv`) {
                const csv = fileFor(PLAIN_CSV, facts);
                if (csv.kind === 'ready') return serve(csv.file, csv.name);
                if (csv.kind === 'pending') return reply(503, FILE_PENDING, csv.retryAfter);
            }
        }
        log('the version facts list neither a bundle nor a verified CSV', {});
        return reply(502, NOT_PREPARED);
    }

    return serve(chosen.file, chosen.name);
};

/** Serves a live part's latest version. A file not written yet answers 503 with its wait, and one
 *  the version cannot make answers 422. The read takes a slot of `gate`, and a full gate answers
 *  503 at once. */
export const serveLatestVersionDownload = async ({
    base,
    specId,
    rendering,
    signal,
    gate,
    cite,
    nameCaller,
    fetchImpl = datasetsFetch,
    deadlineMs = LATEST_VERSION_DEADLINE_MS,
}: {
    base: string;
    specId: string;
    rendering: FileRendering;
    signal?: AbortSignal;
    gate: WaitGate;
    cite?: CiteBundle;
    nameCaller?: (headers: Headers) => void;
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
            fetchImpl: callerFetch(fetchImpl, nameCaller),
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
    fetchImpl: CallerFetch;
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

        const limited = callerRefusal(
            refused.status,
            refused.problem ?? { code: refused.code },
            refused.retryAfter,
        );

        if (limited) return limited;

        if (refused.status === 503) {
            return busy();
        }

        if (refused.status === 400 || refused.status === 422) {
            // A live share's page makes this same request, so the reader meets every refusal there
            // too.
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
        log,
    );
};

const messageOf = (error: unknown): string =>
    error instanceof Error ? error.message : String(error);
