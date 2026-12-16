/**
 * A dataset download on the `/v2` version path, taken while
 * V2_VERSIONS_ENABLED is on (versionsSetting.ts). The version request
 * (route 8, `POST /v2/datasets/{id}/versions` with `{}` and `Prefer: wait`)
 * answers the stored or new version's facts, or 202 with a job. The job is
 * read (route 12, `GET /v2/jobs/{id}`, also with `Prefer: wait`) until it
 * succeeds, and its result's `href` names the version's facts (route 10). The
 * facts list each stored file under its format with a ready `href` (route
 * 11), which answers 302 to the bytes. Every path is the one the API names,
 * followed as given; the site serves `/v2/*` through its gateway
 * (src/app/v2), so a path the API names opens on the site's own host.
 *
 * No DOM or Node dependency, so `node --test` imports it directly.
 */

import type { OperationProgress } from './operationPoll.ts';

/** How long one version request or job read waits for the build, in
 *  seconds: the contract's default for the version request. */
const WAIT = 'wait=25';

/** The pause between two job reads that each returned before the build
 *  finished, so a server that ignores `Prefer` is not read back to back. */
const JOB_READ_PAUSE_MS = 1000;

/** Longer than the worker's own 30-minute task limit, as for the v1
 *  operation poll (operationPoll.ts). */
const JOB_DEADLINE_MS = 35 * 60 * 1000;

/** One file of a version, as the facts list it: its data link (route 11),
 *  the bytes and SHA-256 (hex) of the stored file, and for a file not yet
 *  written the seconds until it is (`ready_in`). */
export type VersionFile = {
    href: string;
    bytes?: number;
    sha256?: string;
    state?: 'stored' | 'pending';
    ready_in?: number;
};

/** The members of a version's facts this module reads. */
type VersionFacts = { id: string; dataset?: string; files?: Record<string, VersionFile> };

/** The format a version's one bundle is built from: the bundle zips this
 *  format's file with the README, sources and citation, so only a download
 *  of this format can arrive as the bundle. */
export const BUNDLE_FORMAT = 'csv';

/** Which file of a version a download wants: the viewer's format and bundle
 *  choice, or the `sha256:<hex>` digest of a file captured earlier. */
export type FileChoice = { format: string; bundle: boolean } | { digest: string };

/** A file of a version as `fileFor` finds it, under `name`, its key in the
 *  facts' `files`: `ready` with a data link, `pending` while it is being
 *  written (`retryAfter` in seconds, a `Retry-After` value), or `absent`
 *  when the version lists no such file and never will. An absent file
 *  found by digest is named by the digest. */
export type FileState =
    | { kind: 'ready'; name: string; file: VersionFile }
    | { kind: 'pending'; name: string; retryAfter: string }
    | { kind: 'absent'; name: string };

/** The download a version request ends in: the version, and the file served
 *  under its `name` in the facts' `files` (`bundle`, or a format). */
export type VersionDownload = {
    version: string;
    dataset: string | null;
    name: string;
    file: VersionFile;
};

/** How long a pending file's refusal asks the viewer to wait, in seconds,
 *  when its facts entry gives no `ready_in`: the share download's own wait
 *  (BUSY_RETRY_AFTER_S in shareDownload.ts). */
const FILE_PENDING_RETRY_AFTER_S = 30;

/** The key in a version's `files` a format and bundle choice is served from:
 *  `bundle` for BUNDLE_FORMAT with the bundle chosen, else the format alone,
 *  since the version's one bundle holds no other format. */
export const servedName = ({ format, bundle }: { format: string; bundle: boolean }): string =>
    bundle && format === BUNDLE_FORMAT ? 'bundle' : format;

/**
 * The one reader of a version's `files`: the file `choice` names, and its
 * state. A format and bundle choice names its key by `servedName`; a digest
 * names the file whose `sha256` it is, so a captured file is served whatever
 * else the version comes to store. A listed entry marked pending, or one
 * chosen by format without a data link, is `pending`, waiting its
 * `ready_in`, else FILE_PENDING_RETRY_AFTER_S. No other file stands in for
 * the one chosen.
 */
export const fileFor = (
    choice: FileChoice,
    facts: { files?: Record<string, VersionFile> } | null | undefined,
): FileState => {
    const files = facts?.files ?? {};
    const [name, file] =
        'digest' in choice
            ? (Object.entries(files).find(
                  ([, entry]) => !!entry.sha256 && `sha256:${entry.sha256}` === choice.digest,
              ) ?? [choice.digest, undefined])
            : [servedName(choice), files[servedName(choice)]];

    // Only route 8's facts list a file before it is written. A file found by
    // digest was written when it was captured, so an entry with no link
    // there breaks the contract and is absent.
    if (!file || (!file.href && 'digest' in choice)) {
        return { kind: 'absent', name };
    }

    if (!file.href || file.state === 'pending') {
        return {
            kind: 'pending',
            name,
            retryAfter: String(file.ready_in ?? FILE_PENDING_RETRY_AFTER_S),
        };
    }

    return { kind: 'ready', name, file };
};

/** A refusal on the version path: the problem's `code`, `status` and
 *  `detail` as the message, read as downloadFailureMessage reads any
 *  Datasets refusal. A file not written yet also carries `retryAfter`, the
 *  seconds to wait as a `Retry-After` value. */
export type VersionPathError = Error & { status: number; code: string | null; retryAfter?: string };

const refusal = (body: unknown, status: number): VersionPathError => {
    const record = (body ?? {}) as { code?: unknown; detail?: unknown; title?: unknown };
    const message =
        typeof record.detail === 'string'
            ? record.detail
            : typeof record.title === 'string'
              ? record.title
              : `The version request answered ${status}`;

    return Object.assign(new Error(message), {
        status,
        code: typeof record.code === 'string' ? record.code : null,
    });
};

/** The download of the file `choice` names, or its refusal: a pending file
 *  503 with the contract's `file_pending` cause and its `retryAfter`, and a
 *  file the version does not list 422 `format_unavailable`, with nothing to
 *  wait for. */
const download = (
    facts: VersionFacts,
    choice: { format: string; bundle: boolean },
    version: string,
): VersionDownload => {
    const found = fileFor(choice, facts);

    if (found.kind === 'pending') {
        throw Object.assign(
            new Error(
                `This version's ${found.name} file is not ready yet. Try again in ${found.retryAfter} seconds.`,
            ),
            { status: 503, code: 'file_pending', retryAfter: found.retryAfter },
        ) satisfies VersionPathError;
    }

    if (found.kind === 'absent') {
        throw Object.assign(
            new Error(
                found.name === 'bundle'
                    ? 'This version has no README, sources and citation to zip with the CSV. Untick README to download the CSV alone.'
                    : `This version has no ${found.name} file. Choose another format.`,
            ),
            { status: 422, code: 'format_unavailable' },
        ) satisfies VersionPathError;
    }

    return { version, dataset: facts.dataset ?? null, name: found.name, file: found.file };
};

type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

export type RequestVersionOptions = {
    /** The site's address of `/v2`, '' for the page's own origin. */
    base?: string;
    signal?: AbortSignal;
    /** Rows written against the estimate, on every read of a running job
     *  whose estimate is known. */
    onProgress?: (progress: OperationProgress) => void;
    fetchImpl?: Fetch;
    sleep?: (ms: number) => Promise<void>;
    now?: () => number;
    deadlineMs?: number;
};

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const json = (res: Response): Promise<unknown> => res.json().catch(() => null);

type Job = {
    id?: string;
    status?: string;
    progress?: { rows_written?: number; rows_estimated?: number | null };
    result?: { version?: string; href?: string };
    problem?: unknown;
};

const reportProgress = (job: Job, onProgress: RequestVersionOptions['onProgress']) => {
    const written = job.progress?.rows_written;
    const estimated = job.progress?.rows_estimated;

    if (typeof written === 'number' && typeof estimated === 'number') {
        onProgress?.({ rows_written: written, estimate_rows: estimated });
    }
};

/**
 * Requests the latest version of dataset `specId` and resolves to the file
 * the viewer chose of it (`fileFor`). A refusal at any step throws a
 * `VersionPathError`, and an abort of `signal` an `AbortError`.
 */
export async function requestVersionFile(
    specId: string,
    choice: { format: string; bundle: boolean },
    {
        base = '',
        signal,
        onProgress,
        fetchImpl = (url, init) => fetch(url, init),
        sleep = defaultSleep,
        now = Date.now,
        deadlineMs = JOB_DEADLINE_MS,
    }: RequestVersionOptions = {},
): Promise<VersionDownload> {
    const requested = await fetchImpl(
        `${base}/v2/datasets/${encodeURIComponent(specId)}/versions`,
        {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Prefer: WAIT },
            body: '{}',
            cache: 'no-store',
            signal,
        },
    );
    const body = await json(requested);

    if (requested.status !== 202) {
        if (!requested.ok) {
            throw refusal(body, requested.status);
        }

        const facts = body as VersionFacts;

        return download(facts, choice, facts.id);
    }

    let job = body as Job;
    const jobHref =
        requested.headers.get('location') ??
        (typeof job.id === 'string' ? `/v2/jobs/${encodeURIComponent(job.id)}` : null);

    if (!jobHref) {
        throw refusal(null, requested.status);
    }

    // The poll's deadline, from the 202: no read starts past it, one signal
    // on every read aborts a read still open at it, and a read that answers
    // past it is not taken.
    const deadline = now() + deadlineMs;
    const expiry = new AbortController();
    const timer = setTimeout(() => expiry.abort(), deadlineMs);
    const bounded = signal ? AbortSignal.any([signal, expiry.signal]) : expiry.signal;
    const pastDeadline = () =>
        Object.assign(new Error('The build is taking too long. Try again later.'), {
            status: 504,
            code: 'job_deadline',
        }) satisfies VersionPathError;
    const read = async (path: string, init: RequestInit = {}) => {
        if (now() > deadline) {
            throw pastDeadline();
        }

        try {
            const res = await fetchImpl(`${base}${path}`, { ...init, signal: bounded });
            const readBody = await json(res);

            if (expiry.signal.aborted || now() > deadline) {
                throw pastDeadline();
            }

            return { res, body: readBody };
        } catch (error) {
            if (expiry.signal.aborted && !signal?.aborted) {
                throw pastDeadline();
            }

            throw error;
        }
    };

    try {
        while (job.status !== 'succeeded') {
            if (job.status === 'failed') {
                const problem = job.problem as { status?: unknown } | undefined;

                throw refusal(problem, typeof problem?.status === 'number' ? problem.status : 500);
            }

            reportProgress(job, onProgress);

            const started = now();
            const jobRead = await read(jobHref, {
                headers: { Prefer: WAIT },
                cache: 'no-store',
            });

            if (!jobRead.res.ok) {
                throw refusal(jobRead.body, jobRead.res.status);
            }

            job = jobRead.body as Job;

            if (job.status !== 'succeeded' && job.status !== 'failed') {
                if (now() - started < JOB_READ_PAUSE_MS) {
                    await sleep(JOB_READ_PAUSE_MS);
                }
            }
        }

        const versionHref = job.result?.href;

        if (!versionHref) {
            throw refusal(null, 500);
        }

        const factsRead = await read(versionHref);
        const facts = factsRead.body as VersionFacts | null;

        if (!factsRead.res.ok || !facts) {
            throw refusal(facts, factsRead.res.status);
        }

        return download(facts, choice, facts.id ?? job.result?.version ?? '');
    } finally {
        clearTimeout(timer);
    }
}
