/**
 * A dataset download on the `/v2` version path. Every path is the one the API names, followed as
 * given: the site serves `/v2/*` through its gateway, so it opens on the site's own host.
 * No DOM or Node dependency, so `node --test` imports this module directly.
 */

import { apisCall, globalFetch } from '../apis/call.ts';
import { asRecord } from '../asRecord.ts';
import { pause } from '../pause.ts';

import { spentAllowanceText } from './problemText.ts';
import { refusalRetryable } from './refusalRetryable.ts';
import { isProblem } from './v2/problem.ts';
import type { FileDigest, Job, Problem, VersionFacts } from './v2/types.ts';
import { namedWithdrawal } from './withdrawn.ts';

export type { VersionFacts };

/** Seconds one version request or job read waits for the build: the contract's default for the
 *  version request. */
const WAIT = 'wait=25';

/** Keeps a server that ignores `Prefer` from being read back to back. */
const JOB_READ_PAUSE_MS = 1000;

/** Longer than the worker's 30-minute task limit. */
const JOB_DEADLINE_MS = 35 * 60 * 1000;

export const FILE_WAIT_MS = 2 * 60 * 1000;

export type VersionFile = FileDigest;

/** The bundle zips this format's file with the README, sources and citation, so only a download of
 *  this format can arrive as the bundle. */
export const BUNDLE_FORMAT = 'csv';

export const OVER_ANONYMOUS_CAP = 'build_over_anonymous_cap';

export type FileChoice = { format: string; bundle: boolean } | { digest: string };

/** `absent` means the version lists no such file and never will. `retryAfter` is in seconds. `name`
 *  is the key in the facts' `files`, or the digest of an absent file looked up by digest. */
export type FileState =
    | { kind: 'ready'; name: string; file: VersionFile }
    | { kind: 'pending'; name: string; file: VersionFile; retryAfter: string }
    | { kind: 'absent'; name: string };

/** `name` is the file's key in the facts' `files`, `open` the address the browser opens, and `keep`
 *  the digest a citation keeps the version by. */
export type VersionDownload = {
    version: string;
    dataset: string;
    name: string;
    file: VersionFile;
    open: string;
    keep: string | null;
};

/** The digest a citation or a snapshot capture keeps a version by: `sha256:` and the SHA-256 of its
 *  CSV. Null when the facts list no CSV digest. */
export const keepDigest = (facts: { files?: Record<string, VersionFile> }): string | null => {
    const sha256 = facts.files?.[BUNDLE_FORMAT]?.sha256;

    return sha256 ? `sha256:${sha256}` : null;
};

/** The wait, in seconds, for a pending file whose facts give no `ready_in`: the same as
 *  `BUSY_RETRY_AFTER_S` in shareDownload.ts. */
const FILE_PENDING_RETRY_AFTER_S = 30;

/** The version's one bundle has no format but `BUNDLE_FORMAT`. */
export const servedName = ({ format, bundle }: { format: string; bundle: boolean }): string =>
    bundle && format === BUNDLE_FORMAT ? 'bundle' : format;

/** Any other listed file, one in a state the site does not know included, is still being written. */
export const fileReady = (file: VersionFile): boolean => !!file.href && file.state === 'stored';

/** The one reader of a version's `files`. A digest finds the file by its `sha256`, so a captured
 *  file is served whatever else the version comes to store. No other file stands in for the one
 *  chosen. */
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

    // A file found by digest was written when it was captured, so an entry with no link there
    // breaks the contract and is absent.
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

/** A refusal on the version path, with its `detail` as the message. `problem` is the whole problem
 *  document when the API sent one. `retryable` says whether asking again can succeed. */
export type VersionPathError = Error & {
    status: number;
    code: string | null;
    retryable: boolean;
    problem?: Problem;
    retryAfter?: string;
};

const A_MINUTE_S = 60;

const ASKS_RETRY = /\b(retry|(try|ask|search) again)\b/i;

/** "Try again in a minute" is added only where that can succeed and the message does not say so. */
export const refusalSentence = (error: Error, guest = false): string => {
    const { retryable, code, problem } = error as Partial<VersionPathError>;
    const spent = spentAllowanceText({ ...problem, code: code ?? undefined }, guest);

    if (spent) return spent;

    const said = /[.!?]$/.test(error.message) ? error.message : `${error.message}.`;

    return retryable && !ASKS_RETRY.test(said) && (problem?.retry_after ?? 0) <= A_MINUTE_S
        ? `${said} Try again in a minute.`
        : said;
};

const refusal = (answer: unknown, status: number, headers?: Headers): VersionPathError => {
    const retryAfter = headers?.get('Retry-After');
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
        ...(retryAfter ? { retryAfter } : {}),
    });
};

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

const PAGE_ORIGIN = 'https://page.invalid';

/** Null for anything but a path or an http(s) URL: `javascript:`, or `//host`, which reads as a
 *  path and leaves the site. */
export const openableFile = (href: string, base = ''): string | null => {
    if (/^https?:\/\//i.test(href)) return URL.canParse(href) ? href : null;

    return href.startsWith('/') &&
        URL.canParse(href, PAGE_ORIGIN) &&
        new URL(href, PAGE_ORIGIN).origin === PAGE_ORIGIN
        ? `${base}${href}`
        : null;
};

const pendingRefusal = (name: string, retryAfter: string): VersionPathError =>
    Object.assign(
        new Error(
            `This version's ${name} file is not ready yet. Try again in ${retryAfter} seconds.`,
        ),
        { status: 503, code: 'file_pending', retryable: true, retryAfter },
    );

const absentRefusal = (name: string): VersionPathError =>
    Object.assign(
        new Error(
            name === 'bundle'
                ? 'This version has no README, sources and citation to zip with the CSV. Untick README to download the CSV alone.'
                : `This version has no ${name} file. Choose another format.`,
        ),
        { status: 422, code: 'format_unavailable', retryable: false },
    );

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
    base?: string;
    signal?: AbortSignal;
    fetchImpl?: Fetch;
    sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
    now?: () => number;
    deadlineMs?: number;
};

const json = (res: Response): Promise<unknown> => res.json().catch(() => null);

/** Resolves to the chosen file of the dataset's latest version. A pending file with a `ready_in` is
 *  read again then, for `FILE_WAIT_MS` at most and within `deadlineMs` of the request. A refusal
 *  throws a `VersionPathError`, and an abort of `signal` an `AbortError`. */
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

/** Resolves to the latest version's facts, following the build's job when it ran past the wait. A
 *  refusal throws a `VersionPathError`, and an abort of `signal` an `AbortError`. */
export async function requestVersionFacts(
    specId: string,
    {
        base = '',
        signal,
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
            throw refusal(body, requested.status, requested.headers);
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

    // Runs from the 202: no read starts past it, a read still open at it is aborted, and one that
    // answers past it is not taken.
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
            const started = now();
            const jobRead = await read(jobHref, {
                headers: { Prefer: WAIT },
                cache: 'no-store',
            });

            if (!jobRead.res.ok) {
                throw refusal(jobRead.body, jobRead.res.status, jobRead.res.headers);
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

        if (!res.ok) throw refusal(facts, res.status, res.headers);
        if (!isFacts(facts)) throw unreadable('The version read', res.status);

        return facts;
    } finally {
        clearTimeout(timer);
    }
}
