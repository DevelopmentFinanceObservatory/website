/**
 * A dataset download on the `/v2` version path, taken while
 * V2_VERSIONS_ENABLED is on (versionsSetting.ts). The version request
 * (route 8, `POST /v2/datasets/{id}/versions` with `{}` and `Prefer: wait`)
 * answers the stored or new version's facts, or 202 with a job. The job is
 * read (route 12, `GET /v2/jobs/{id}`, also with `Prefer: wait`) until it
 * is done, and its result's `href` names the version's facts (route 10). The
 * facts list each file under its format with its `state` and a ready `href`
 * (route 11), which answers 302 to the bytes. Every path is the one the API
 * names, followed as given; the site serves `/v2/*` through its gateway
 * (src/app/v2), so a path the API names opens on the site's own host.
 *
 * No DOM or Node dependency, so `node --test` imports it directly.
 */

import { apisCall, globalFetch } from '../apis/call.ts';
import { asRecord } from '../asRecord.ts';
import { pause } from '../pause.ts';

import type { OperationProgress } from './operationPoll.ts';
import { spentAllowanceText } from './problemText.ts';
import { refusalRetryable } from './refusalRetryable.ts';
import { isProblem } from './v2/problem.ts';
import type { FileDigest, Job, Problem, VersionFacts } from './v2/types.ts';
import { namedWithdrawal } from './withdrawn.ts';

export type { VersionFacts };

/** How long one version request or job read waits for the build, in
 *  seconds: the contract's default for the version request. */
const WAIT = 'wait=25';

/** The pause between two job reads that each returned before the build
 *  finished, so a server that ignores `Prefer` is not read back to back. */
const JOB_READ_PAUSE_MS = 1000;

/** Longer than the worker's own 30-minute task limit, as for the v1
 *  operation poll (operationPoll.ts). */
const JOB_DEADLINE_MS = 35 * 60 * 1000;

/** The longest a download waits for a file still being written. */
export const FILE_WAIT_MS = 2 * 60 * 1000;

/** One file of a version, as the facts list it: its data link (route 11),
 *  its `state`, the bytes and SHA-256 (hex) of a written CSV or Parquet file,
 *  and for a file not yet written the seconds until it is (`ready_in`). An
 *  xlsx or bundle entry (`FileLink`) is the same less the bytes and digest. */
export type VersionFile = FileDigest;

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
    | { kind: 'pending'; name: string; file: VersionFile; retryAfter: string }
    | { kind: 'absent'; name: string };

/** The download a version request ends in: the version, the file served
 *  under its `name` in the facts' `files` (`bundle`, or a format), `open`,
 *  the address the browser opens for it, the file's link in the facts
 *  (openableFile), and `keep`, the digest
 *  the pin door keeps the version by (keepDigest). */
export type VersionDownload = {
    version: string;
    dataset: string;
    name: string;
    file: VersionFile;
    open: string;
    keep: string | null;
};

/** The digest the pin door keeps a `/v2` version by: `sha256:` and the
 *  SHA-256 of its CSV file, which a snapshot capture keeps it by too
 *  (captureVersion in snapshot.ts). Null when the facts list no CSV digest. */
export const keepDigest = (facts: { files?: Record<string, VersionFile> }): string | null => {
    const sha256 = facts.files?.[BUNDLE_FORMAT]?.sha256;

    return sha256 ? `sha256:${sha256}` : null;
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

/** Whether a listed file of a version can be opened now: it has a data link
 *  and is `stored`. Any other listed file, a state the site does not know
 *  among them, is still being written. */
export const fileReady = (file: VersionFile): boolean => !!file.href && file.state === 'stored';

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

    // A file found by digest was written when it was captured, so an entry
    // with no link there breaks the contract and is absent.
    if (!file || (!file.href && 'digest' in choice)) {
        return { kind: 'absent', name };
    }

    if (!fileReady(file)) {
        return {
            kind: 'pending',
            name,
            file,
            retryAfter: String(file.ready_in ?? FILE_PENDING_RETRY_AFTER_S),
        };
    }

    return { kind: 'ready', name, file };
};

/** A refusal on the version path: the problem's `code`, `status` and
 *  `detail` as the message, read as downloadFailureMessage reads any
 *  Datasets refusal. A refusal the API sent as a problem document carries it
 *  whole as `problem`, with its `action` and `next`. `retryable` says whether
 *  asking again can succeed (refusalRetryable). A file not written yet
 *  also carries `retryAfter`, the seconds to wait as a `Retry-After` value. */
export type VersionPathError = Error & {
    status: number;
    code: string | null;
    retryable: boolean;
    problem?: Problem;
    retryAfter?: string;
};

/** The longest wait, in seconds, "in a minute" is said for. */
const A_MINUTE_S = 60;

/** A message that already asks for a retry, as the API's "...failed; retry"
 *  and pendingRefusal's do. */
const ASKS_RETRY = /\b(retry|(try|ask|search) again)\b/i;

/** What a refusal says: that an allowance is spent (spentAllowanceText), or its
 *  own message as a sentence, then to try again in a minute, where that can
 *  succeed and the message does not say so. */
export const refusalSentence = (error: Error, guest = false): string => {
    const { retryable, code, problem } = error as Partial<VersionPathError>;
    const spent = spentAllowanceText({ ...problem, code: code ?? undefined }, guest);

    if (spent) return spent;

    const said = /[.!?]$/.test(error.message) ? error.message : `${error.message}.`;

    return retryable && !ASKS_RETRY.test(said) && (problem?.retry_after ?? 0) <= A_MINUTE_S
        ? `${said} Try again in a minute.`
        : said;
};

const refusal = (answer: unknown, status: number): VersionPathError => {
    const body = namedWithdrawal(answer);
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
        retryable: refusalRetryable(body, status),
        ...(isProblem(body) ? { problem: body } : {}),
    });
};

/** A 2xx reply whose body is not what its route answers. */
const unreadable = (what: string, status: number): VersionPathError =>
    Object.assign(new Error(`${what} answered ${status} with a body the site cannot read.`), {
        status,
        code: null,
        retryable: false,
    });

const isFacts = (value: unknown): value is VersionFacts => {
    const facts = asRecord(value);

    return typeof facts?.id === 'string' && typeof asRecord(facts.dataset)?.id === 'string';
};

const isJob = (value: unknown): value is Job => typeof asRecord(value)?.done === 'boolean';

// The origin a path of the site's own resolves on, where `base` names none.
const PAGE_ORIGIN = 'https://page.invalid';

/** The address that opens the file at `href`, a path on the `/v2` at `base` or
 *  an http(s) URL. Null for any other: `javascript:`, or `//host`, which reads
 *  as a path and leaves the site. */
export const openableFile = (href: string, base = ''): string | null => {
    if (/^https?:\/\//i.test(href)) return URL.canParse(href) ? href : null;

    return href.startsWith('/') &&
        URL.canParse(href, PAGE_ORIGIN) &&
        new URL(href, PAGE_ORIGIN).origin === PAGE_ORIGIN
        ? `${base}${href}`
        : null;
};

/** A file listed and not yet written: 503 with the contract's `file_pending`
 *  cause, waiting `retryAfter` seconds. */
const pendingRefusal = (name: string, retryAfter: string): VersionPathError =>
    Object.assign(
        new Error(
            `This version's ${name} file is not ready yet. Try again in ${retryAfter} seconds.`,
        ),
        { status: 503, code: 'file_pending', retryable: true, retryAfter },
    );

/** A file the version cannot make: 422 `format_unavailable`, with nothing to
 *  wait for. A missing bundle names the switch that drops it. */
const absentRefusal = (name: string): VersionPathError =>
    Object.assign(
        new Error(
            name === 'bundle'
                ? 'This version has no README, sources and citation to zip with the CSV. Untick README to download the CSV alone.'
                : `This version has no ${name} file. Choose another format.`,
        ),
        { status: 422, code: 'format_unavailable', retryable: false },
    );

/** The download of the file `choice` names, or its refusal (pendingRefusal,
 *  absentRefusal). */
const download = (
    facts: VersionFacts,
    choice: { format: string; bundle: boolean },
    base: string,
): VersionDownload => {
    const found = fileFor(choice, facts);

    if (found.kind === 'pending') {
        throw pendingRefusal(found.name, found.retryAfter);
    }

    if (found.kind === 'absent') {
        throw absentRefusal(found.name);
    }

    const open = openableFile(found.file.href, base);

    if (open === null) {
        throw Object.assign(
            new Error(`The link to this version's ${found.name} file is not valid.`),
            {
                status: 502,
                code: null,
                retryable: false,
            },
        ) satisfies VersionPathError;
    }

    return {
        version: facts.id,
        dataset: facts.dataset.id,
        name: found.name,
        file: found.file,
        open,
        keep: keepDigest(facts),
    };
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
    sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
    now?: () => number;
    deadlineMs?: number;
};

const json = (res: Response): Promise<unknown> => res.json().catch(() => null);

const reportProgress = (job: Job, onProgress: RequestVersionOptions['onProgress']) => {
    const written = job.progress?.rows_written;
    const estimated = job.progress?.rows_estimated;

    if (typeof written === 'number' && typeof estimated === 'number') {
        onProgress?.({ rows_written: written, estimate_rows: estimated });
    }
};

/**
 * Requests the latest version of dataset `specId` and resolves to the file
 * the viewer chose of it (`fileFor`), opened at the link the facts list. While
 * the facts say when a pending file is ready (`ready_in`), they are read again
 * then, for FILE_WAIT_MS at most, and within `deadlineMs` of the request. A refusal at any step throws a
 * `VersionPathError`, and an abort of `signal` an `AbortError`.
 */
export async function requestVersionFile(
    specId: string,
    choice: { format: string; bundle: boolean },
    options: RequestVersionOptions = {},
): Promise<VersionDownload> {
    const { base = '', signal, fetchImpl = globalFetch, sleep = pause, now = Date.now } = options;
    const deadline = now() + (options.deadlineMs ?? Infinity);
    let facts = await requestVersionFacts(specId, options);
    const until = Math.min(now() + FILE_WAIT_MS, deadline);

    for (;;) {
        const found = fileFor(choice, facts);
        const readyIn = found.kind === 'pending' ? found.file.ready_in : undefined;

        if (readyIn === undefined || now() + readyIn * 1000 > until) {
            return download(facts, choice, base);
        }

        await sleep(Math.max(readyIn * 1000, JOB_READ_PAUSE_MS), signal);

        const res = await apisCall(
            fetchImpl,
            `${base}/v2/datasets/${encodeURIComponent(facts.dataset.id)}/versions/${encodeURIComponent(facts.id)}`,
            { cache: 'no-store', signal },
        );
        const body = await json(res);

        if (!res.ok) throw refusal(body, res.status);
        if (!isFacts(body)) throw unreadable('The version read', res.status);

        facts = body;
    }
}

/**
 * Requests the latest version of dataset `specId` and resolves to its facts,
 * read from the job's result when the build ran past the wait. The job is
 * read at the address the 202's `Location` names until it is `done`. A
 * refusal at any step throws a `VersionPathError`, and an abort of `signal`
 * an `AbortError`.
 */
export async function requestVersionFacts(
    specId: string,
    {
        base = '',
        signal,
        onProgress,
        fetchImpl = globalFetch,
        sleep = pause,
        now = Date.now,
        deadlineMs = JOB_DEADLINE_MS,
    }: RequestVersionOptions = {},
): Promise<VersionFacts> {
    const requested = await apisCall(
        fetchImpl,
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

        if (!isFacts(body)) throw unreadable('The version request', requested.status);

        return body;
    }

    if (!isJob(body)) throw unreadable('The version request', requested.status);

    let job = body;
    const jobHref = requested.headers.get('location');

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
            retryable: true,
        }) satisfies VersionPathError;
    const read = async (url: string, init: RequestInit = {}) => {
        if (now() > deadline) {
            throw pastDeadline();
        }

        try {
            const res = await apisCall(fetchImpl, `${base}${url}`, { ...init, signal: bounded });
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
        while (!job.done) {
            reportProgress(job, onProgress);

            const started = now();
            const jobRead = await read(jobHref, {
                headers: { Prefer: WAIT },
                cache: 'no-store',
            });

            if (!jobRead.res.ok) {
                throw refusal(jobRead.body, jobRead.res.status);
            }

            if (!isJob(jobRead.body)) throw unreadable('The job read', jobRead.res.status);

            job = jobRead.body;

            if (!job.done && now() - started < JOB_READ_PAUSE_MS) {
                await sleep(JOB_READ_PAUSE_MS, signal);
            }
        }

        const result = 'result' in job ? job.result : undefined;

        if (!result) {
            const problem = 'problem' in job ? job.problem : undefined;

            throw refusal(problem, problem?.status ?? 500);
        }

        // A result of another kind names no version, so its link is not followed.
        if (result.kind !== 'version') throw unreadable('The job read', 200);

        const { res, body: facts } = await read(result.href);

        if (!res.ok) throw refusal(facts, res.status);
        if (!isFacts(facts)) throw unreadable('The version read', res.status);

        return facts;
    } finally {
        clearTimeout(timer);
    }
}
