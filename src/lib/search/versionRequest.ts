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

/** The download a version request ends in: the version, the file chosen,
 *  and whether that file is the bundle. */
export type VersionDownload = {
    version: string;
    dataset: string | null;
    file: VersionFile;
    bundled: boolean;
};

const download = (
    facts: VersionFacts,
    choice: { format: string; bundle: boolean },
    version: string,
): VersionDownload => {
    const file = chosenFile(facts.files, choice);

    return {
        version,
        dataset: facts.dataset ?? null,
        file,
        bundled: file === facts.files?.['bundle'],
    };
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

/** How long a pending file's refusal asks the viewer to wait, in seconds,
 *  when its facts entry gives no `ready_in`: the share download's own wait
 *  (BUSY_RETRY_AFTER_S in shareDownload.ts). */
const FILE_PENDING_RETRY_AFTER_S = 30;

/** The file the viewer's choices name among those the version stores: the
 *  bundle when the bundle is chosen, else the chosen format. A version that
 *  lists no such file, or lists it still pending, is refused with status 503,
 *  the contract's `file_pending` cause as the code, and `retryAfter` from
 *  the entry's `ready_in`, else FILE_PENDING_RETRY_AFTER_S. No other file
 *  stands in for the one chosen. */
export const chosenFile = (
    files: Record<string, VersionFile> | undefined,
    { format, bundle }: { format: string; bundle: boolean },
): VersionFile => {
    const name = bundle ? 'bundle' : format;
    const file = files?.[name];

    if (!file?.href || file.state === 'pending') {
        const retryAfter = String(file?.ready_in ?? FILE_PENDING_RETRY_AFTER_S);

        throw Object.assign(
            new Error(
                `This version's ${name} file is not ready yet. Try again in ${retryAfter} seconds.`,
            ),
            { status: 503, code: 'file_pending', retryAfter },
        ) satisfies VersionPathError;
    }

    return file;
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
 * the viewer chose of it (`chosenFile`). A refusal at any step throws a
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

    const deadline = now() + deadlineMs;

    while (job.status !== 'succeeded') {
        if (job.status === 'failed') {
            const problem = job.problem as { status?: unknown } | undefined;

            throw refusal(problem, typeof problem?.status === 'number' ? problem.status : 500);
        }

        reportProgress(job, onProgress);

        if (now() > deadline) {
            throw Object.assign(new Error('The build is taking too long. Try again later.'), {
                status: 504,
                code: 'job_deadline',
            }) satisfies VersionPathError;
        }

        const started = now();
        const read = await fetchImpl(`${base}${jobHref}`, {
            headers: { Prefer: WAIT },
            cache: 'no-store',
            signal,
        });
        const readBody = await json(read);

        if (!read.ok) {
            throw refusal(readBody, read.status);
        }

        job = readBody as Job;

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

    const factsRead = await fetchImpl(`${base}${versionHref}`, { signal });
    const facts = (await json(factsRead)) as VersionFacts | null;

    if (!factsRead.ok || !facts) {
        throw refusal(facts, factsRead.status);
    }

    return download(facts, choice, facts.id ?? job.result?.version ?? '');
}
