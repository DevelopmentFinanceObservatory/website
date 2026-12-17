import { get as httpGet, type IncomingMessage } from 'node:http';
import { get as httpsGet } from 'node:https';
import { text } from 'node:stream/consumers';

import {
    type Copies,
    DOCUMENT_IDS,
    type DocumentId,
    documentOf,
    queryUrl,
    readDocument,
    type Refusal,
    SITE_COPY_QUERY,
} from './content.ts';
import type { CmsConfig } from './setting.ts';

/**
 * The site's copy held in memory: for each document, the last version that
 * passed its reader (`readDocument` in content.ts). Pages take the copy as it
 * is and never wait on Sanity.
 *
 * A render that finds the last read older than the read interval (`current`),
 * or a call to the status route (`refresh`), starts one read of Sanity beside
 * it, and those that come while it runs share it.
 * The read runs inside a request because Cloud Run throttles the CPU between
 * requests, so a timer cannot be trusted to fire (the docs pointer,
 * src/lib/docs/source/pointer.ts, works the same way).
 *
 * The read goes through Node's own HTTP client (`getOutsideNext`). It
 * starts inside the render that finds the copy due, a prerender or a
 * background revalidation included, and Next's `fetch` turns such a render
 * dynamic for a request it may not cache.
 *
 * A read is one query for the published documents. A document that passes
 * replaces its copy, and the documents whose `_rev` changed are logged in one
 * `cms_copy_loaded` line. A document that is refused or missing keeps the
 * last version that passed and logs `cms_copy_refused` at ERROR, and every
 * later read that finds the same version logs it again, so an alert on the
 * line stays open until an editor publishes a version that passes. A read
 * that fails or outlasts its timeout (READ_TIMEOUT_MS, or the longer one
 * `register()` gives the startup read) keeps the copy, logs
 * `cms_copy_read_failed`, and the next read waits the interval.
 *
 * The copy starts from the documents it is given, and each of them must
 * pass. `status` reports it for GET /api/cms/copy (copyStatus.ts).
 */

export const READ_INTERVAL_MS = 60_000;

// The read runs beside a request and holds up none, so the timeout bounds how
// long a read can hold the slot that requests share.
export const READ_TIMEOUT_MS = 3_000;

/** A document's copy and the revision it was read at (null for a copy that
 *  started from a file, which carries none). */
type Entry<Id extends DocumentId> = { copy: Copies[Id]; rev: string | null };

type Live = { [Id in DocumentId]: Entry<Id> };

/** What the copy holds and how its last read of Sanity went. */
export type CmsCopyStatus = {
    /** `sanity` once a read has put a document live, else what the copy
     *  started from. */
    source: 'sanity' | 'snapshot' | 'file';
    /** When the last read that succeeded started, or null before one. */
    read_at: string | null;
    /** Whole seconds since `read_at`, or null before a read succeeded. */
    age_seconds: number | null;
    /** How the last read ended, or null before one (and with no project). */
    last_read: 'ok' | 'failed' | null;
    /** Why the last read failed, or null when it did not. */
    read_error: string | null;
    /** The documents the last read that succeeded refused or missed, each
     *  kept at its last version that passed. */
    refused: ({ document: DocumentId; rev: string | null } & Refusal)[];
};

export type CmsCopyOptions = {
    /** The documents the copy starts from. Each must pass its reader. */
    documents: unknown[];
    /** What `documents` came from, for `status`. */
    startedFrom: 'snapshot' | 'file';
    /** The project and dataset to read, or null to keep the copy as it
     *  started and ask nothing. */
    sanity: CmsConfig | null;
    intervalMs?: number;
    now?: () => number;
    fetch?: (url: string, init: RequestInit) => Promise<Response>;
    log?: (line: Record<string, unknown>) => void;
};

export type CmsCopy = {
    /** The copy as it stands. Starts a read beside the caller when the last
     *  one is older than the read interval. */
    current: () => Copies;
    /** Reads Sanity now, giving up after `timeoutMs` (READ_TIMEOUT_MS when
     *  omitted), or joins the read running. Never rejects. */
    read: (timeoutMs?: number) => Promise<void>;
    /** Joins the running read, or reads when the last one is older than the
     *  read interval; otherwise does nothing. Never rejects. */
    refresh: () => Promise<void>;
    status: () => CmsCopyStatus;
};

const logLine = (line: Record<string, unknown>) => {
    const text = JSON.stringify(line);

    if (line.severity === 'ERROR') {
        console.error(text);
    } else {
        console.log(text);
    }
};

/** A GET through `node:https` (or `node:http`, for a local server), which
 *  Next does not patch, answered as a `Response`. */
export const getOutsideNext = (url: string, { signal }: RequestInit): Promise<Response> =>
    new Promise<IncomingMessage>((resolve, reject) => {
        const get = url.startsWith('https:') ? httpsGet : httpGet;

        get(url, { signal: signal ?? undefined }, resolve).on('error', reject);
    }).then(async (res) => {
        const body = await text(res);

        // A Response with one of these statuses takes no body.
        return new Response(res.statusCode === 204 || res.statusCode === 304 ? null : body, {
            status: res.statusCode,
        });
    });

/** The published documents Sanity answers the site's query with. It rejects
 *  on any other status, on an answer without a list of documents, and after
 *  `timeoutMs`. The build's snapshot reads through it too (snapshot.ts). */
export const readSanity = async (
    sanity: CmsConfig,
    fetch: NonNullable<CmsCopyOptions['fetch']>,
    timeoutMs: number,
): Promise<unknown[]> => {
    const res = await fetch(queryUrl(sanity, SITE_COPY_QUERY), {
        signal: AbortSignal.timeout(timeoutMs),
    });

    if (res.status !== 200) {
        throw new Error(`Sanity answered HTTP ${res.status}`);
    }

    const body = (await res.json()) as { result?: unknown } | null;
    const answer = body?.result;

    // A 200 without a list of documents is an answer to another question.
    if (!Array.isArray(answer)) {
        throw new Error('Sanity answered without a list of documents');
    }

    return answer;
};

const revOf = (document: unknown): string | null => {
    const rev = (document as { _rev?: unknown } | undefined)?._rev;

    return typeof rev === 'string' ? rev : null;
};

export const createCmsCopy = ({
    documents,
    startedFrom,
    sanity,
    intervalMs = READ_INTERVAL_MS,
    now = Date.now,
    fetch = getOutsideNext,
    log = logLine,
}: CmsCopyOptions): CmsCopy => {
    const start = <Id extends DocumentId>(id: Id): Entry<Id> => {
        const document = documentOf(documents, id);
        const read = readDocument(id, document);

        if (!read.ok) {
            const { field, reason } = read.refusal;

            throw new Error(`cms: the starting copy's ${id} is refused at ${field} (${reason})`, {
                cause: { document: id, ...read.refusal },
            });
        }

        return { copy: read.copy, rev: revOf(document) };
    };

    let live: Live = {
        homePage: start('homePage'),
        navigation: start('navigation'),
        siteSettings: start('siteSettings'),
    };
    let readAt = Number.NEGATIVE_INFINITY;
    let running: Promise<void> | undefined;
    // For `status`: whether a read has put a document live, the start of the
    // last read that succeeded, how the last read ended, and what it refused.
    let fromSanity = false;
    let okAt: number | null = null;
    let lastRead: CmsCopyStatus['last_read'] = null;
    let readError: string | null = null;
    let refused: CmsCopyStatus['refused'] = [];

    /** Document `id` from a read's answer when it passes, and its live
     *  entry when it is refused or missing. */
    const take = <Id extends DocumentId>(
        id: Id,
        answer: unknown[],
        refusals: CmsCopyStatus['refused'],
    ): Entry<Id> => {
        const document = documentOf(answer, id);
        const rev = revOf(document);
        const read = readDocument(id, document);

        if (!read.ok) {
            refusals.push({ document: id, rev, ...read.refusal });
            log({
                severity: 'ERROR',
                message: 'cms_copy_refused',
                document: id,
                rev,
                live_rev: live[id].rev,
                field: read.refusal.field,
                reason: read.refusal.reason,
            });

            return live[id];
        }

        return { copy: read.copy, rev };
    };

    const run = async (sanity: CmsConfig, timeoutMs: number) => {
        readAt = now();

        try {
            const answer = await readSanity(sanity, fetch, timeoutMs);
            const refusals: CmsCopyStatus['refused'] = [];
            const next: Live = {
                homePage: take('homePage', answer, refusals),
                navigation: take('navigation', answer, refusals),
                siteSettings: take('siteSettings', answer, refusals),
            };
            const changed = DOCUMENT_IDS.filter((id) => next[id].rev !== live[id].rev);

            live = next;
            refused = refusals;
            fromSanity ||= refusals.length < DOCUMENT_IDS.length;
            okAt = readAt;
            lastRead = 'ok';
            readError = null;

            if (changed.length > 0) {
                log({
                    severity: 'INFO',
                    message: 'cms_copy_loaded',
                    documents: changed,
                    read_ms: now() - readAt,
                });
            }
        } catch (error) {
            lastRead = 'failed';
            readError = error instanceof Error ? error.message : String(error);
            log({
                severity: 'WARNING',
                message: 'cms_copy_read_failed',
                reason: readError,
                read_ms: now() - readAt,
            });
        }
    };

    const read = (timeoutMs = READ_TIMEOUT_MS): Promise<void> => {
        if (!sanity) {
            return Promise.resolve();
        }

        running ??= run(sanity, timeoutMs).finally(() => {
            running = undefined;
        });

        return running;
    };

    const due = () => sanity !== null && now() - readAt >= intervalMs;

    const refresh = (): Promise<void> => running ?? (due() ? read() : Promise.resolve());

    const status = (): CmsCopyStatus => ({
        source: fromSanity ? 'sanity' : startedFrom,
        read_at: okAt === null ? null : new Date(okAt).toISOString(),
        age_seconds: okAt === null ? null : Math.floor((now() - okAt) / 1000),
        last_read: lastRead,
        read_error: readError,
        refused,
    });

    const current = (): Copies => {
        if (due()) {
            void read();
        }

        return {
            homePage: live.homePage.copy,
            navigation: live.navigation.copy,
            siteSettings: live.siteSettings.copy,
        };
    };

    return { current, read, refresh, status };
};
