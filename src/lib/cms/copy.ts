import { get as httpGet, type IncomingMessage } from 'node:http';
import { get as httpsGet } from 'node:https';

import {
    COLLECTION_MINIMUM,
    COLLECTION_TYPES,
    type CollectionType,
    type Copies,
    DOCUMENT_IDS,
    type DocumentId,
    documentOf,
    type Items,
    itemsOf,
    queryUrl,
    type Read,
    readDocument,
    readItem,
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
 * last version that passed and logs `cms_copy_refused` at ERROR. A
 * collection's item that is refused keeps its last version that passed, or
 * stays off the site until one passes, and an item the answer no longer
 * holds, deleted or unpublished, leaves the site. Every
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
type Entry<Copy> = { copy: Copy; rev: string | null };

type Singletons = { [Id in DocumentId]: Entry<Copies[Id]> };

/** Each document's entry, and each collection's entries by document id. */
type Collections = { [Type in CollectionType]: Map<string, Entry<Items[Type]>> };

type Live = Singletons & Collections;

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
    /** The ids of the documents the last read that succeeded refused or
     *  missed, each kept at its last version that passed or, for an item of
     *  a collection without one, off the site. The route is public, so the
     *  reason for a failed read and each refusal's field and revision are
     *  in the logs alone (`cms_copy_read_failed`, `cms_copy_refused`). */
    refused: string[];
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

// The copy's answer is tens of kilobytes, so a body past this is not the
// copy, and the read gives up on it before it fills the instance's memory.
export const MAX_ANSWER_BYTES = 2_000_000;

/** A GET through `node:https` (or `node:http`, for a local server), which
 *  Next does not patch, answered as a `Response`. It rejects on a body over
 *  MAX_ANSWER_BYTES. */
export const getOutsideNext = (url: string, { signal }: RequestInit): Promise<Response> =>
    new Promise<IncomingMessage>((resolve, reject) => {
        const get = url.startsWith('https:') ? httpsGet : httpGet;

        get(url, { signal: signal ?? undefined }, resolve).on('error', reject);
    }).then(async (res) => {
        const chunks: Buffer[] = [];
        let size = 0;

        for await (const chunk of res as AsyncIterable<Buffer>) {
            size += chunk.length;

            if (size > MAX_ANSWER_BYTES) {
                res.destroy();
                throw new Error(`Sanity answered with more than ${MAX_ANSWER_BYTES} bytes`);
            }

            chunks.push(chunk);
        }

        const body = Buffer.concat(chunks).toString('utf8');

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
    const started = <Copy>(id: string, read: Read<Copy>, document: unknown): Entry<Copy> => {
        if (!read.ok) {
            const { field, reason } = read.refusal;

            throw new Error(`cms: the starting copy's ${id} is refused at ${field} (${reason})`, {
                cause: { document: id, ...read.refusal },
            });
        }

        return { copy: read.copy, rev: revOf(document) };
    };
    const start = <Id extends DocumentId>(id: Id): Entry<Copies[Id]> =>
        started(id, readDocument(id, documentOf(documents, id)), documentOf(documents, id));
    const startItems = <Type extends CollectionType>(type: Type) =>
        new Map(
            itemsOf(documents, type).map((document) => [
                document._id,
                started(document._id, readItem(type, document), document),
            ]),
        );

    let live: Live = {
        homePage: start('homePage'),
        aboutPage: start('aboutPage'),
        aiPolicyPage: start('aiPolicyPage'),
        publicationsPage: start('publicationsPage'),
        studioPage: start('studioPage'),
        dataPage: start('dataPage'),
        sourcesPage: start('sourcesPage'),
        roadmapPage: start('roadmapPage'),
        libraryPage: start('libraryPage'),
        navigation: start('navigation'),
        siteSettings: start('siteSettings'),
        publication: startItems('publication'),
    };
    let readAt = Number.NEGATIVE_INFINITY;
    let running: Promise<void> | undefined;
    // For `status`: whether a read has put a document live, the start of the
    // last read that succeeded, how the last read ended, and what it refused.
    let fromSanity = false;
    let okAt: number | null = null;
    let lastRead: CmsCopyStatus['last_read'] = null;
    let refused: CmsCopyStatus['refused'] = [];

    /** Document `id` of a read's answer when it passes, else `before`,
     *  with the refusal pushed onto `refusals` and logged. */
    const taken = <Copy>(
        id: string,
        document: unknown,
        read: Read<Copy>,
        before: Entry<Copy> | undefined,
        refusals: CmsCopyStatus['refused'],
    ): Entry<Copy> | undefined => {
        const rev = revOf(document);

        if (read.ok) {
            return { copy: read.copy, rev };
        }

        refusals.push(id);
        log({
            severity: 'ERROR',
            message: 'cms_copy_refused',
            document: id,
            rev,
            live_rev: before?.rev ?? null,
            field: read.refusal.field,
            reason: read.refusal.reason,
        });

        return before;
    };

    /** Document `id` from a read's answer when it passes, and its live
     *  entry when it is refused or missing. */
    const take = <Id extends DocumentId>(
        id: Id,
        answer: unknown[],
        refusals: CmsCopyStatus['refused'],
    ): Entry<Copies[Id]> => {
        const document = documentOf(answer, id);
        // Indexed as Singletons, which TypeScript narrows by `id`, and Live
        // does not.
        const before = (live as Singletons)[id];

        return taken(id, document, readDocument(id, document), before, refusals) ?? before;
    };

    /** Collection `type` as a read's answer holds it: each item that
     *  passes, and the live entry of each that is refused. Fewer passing
     *  than a build needs keeps the live collection, refused, so the site
     *  holds what the next build would. */
    const takeItems = <Type extends CollectionType>(
        type: Type,
        answer: unknown[],
        refusals: CmsCopyStatus['refused'],
    ): Map<string, Entry<Items[Type]>> => {
        const next = new Map<string, Entry<Items[Type]>>();
        const current: Collections[Type] = live[type];

        for (const document of itemsOf(answer, type)) {
            const before = current.get(document._id);
            const entry = taken(document._id, document, readItem(type, document), before, refusals);

            if (entry) {
                next.set(document._id, entry);
            }
        }

        if (next.size < COLLECTION_MINIMUM[type]) {
            taken(
                type,
                undefined,
                { ok: false, refusal: { field: 'document', reason: 'missing' } },
                undefined,
                refusals,
            );

            return current;
        }

        return next;
    };

    const run = async (sanity: CmsConfig, timeoutMs: number) => {
        readAt = now();

        try {
            const answer = await readSanity(sanity, fetch, timeoutMs);

            // A dataset made private answers an anonymous read with an empty
            // list, which would otherwise read as every item deleted.
            if (!DOCUMENT_IDS.some((id) => documentOf(answer, id) !== undefined)) {
                throw new Error("the answer holds none of the site's documents");
            }

            const refusals: CmsCopyStatus['refused'] = [];
            const next: Live = {
                homePage: take('homePage', answer, refusals),
                aboutPage: take('aboutPage', answer, refusals),
                aiPolicyPage: take('aiPolicyPage', answer, refusals),
                publicationsPage: take('publicationsPage', answer, refusals),
                studioPage: take('studioPage', answer, refusals),
                dataPage: take('dataPage', answer, refusals),
                sourcesPage: take('sourcesPage', answer, refusals),
                roadmapPage: take('roadmapPage', answer, refusals),
                libraryPage: take('libraryPage', answer, refusals),
                navigation: take('navigation', answer, refusals),
                siteSettings: take('siteSettings', answer, refusals),
                publication: takeItems('publication', answer, refusals),
            };
            const changed = [
                ...DOCUMENT_IDS.filter((id) => next[id].rev !== live[id].rev),
                // An item added, changed, or gone.
                ...COLLECTION_TYPES.flatMap((type) =>
                    [...new Set([...live[type].keys(), ...next[type].keys()])].filter(
                        (id) => next[type].get(id)?.rev !== live[type].get(id)?.rev,
                    ),
                ),
            ];
            // A document that passed is a new entry, and a refused one
            // keeps its live entry.
            const installed =
                DOCUMENT_IDS.some((id) => next[id] !== live[id]) ||
                COLLECTION_TYPES.some((type) =>
                    [...next[type]].some(([id, entry]) => entry !== live[type].get(id)),
                );

            live = next;
            refused = refusals;
            fromSanity ||= installed;
            okAt = readAt;
            lastRead = 'ok';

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
            log({
                severity: 'WARNING',
                message: 'cms_copy_read_failed',
                reason: error instanceof Error ? error.message : String(error),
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
        refused,
    });

    const current = (): Copies => {
        if (due()) {
            void read();
        }

        return {
            homePage: live.homePage.copy,
            aboutPage: live.aboutPage.copy,
            aiPolicyPage: live.aiPolicyPage.copy,
            publicationsPage: live.publicationsPage.copy,
            studioPage: live.studioPage.copy,
            dataPage: live.dataPage.copy,
            sourcesPage: live.sourcesPage.copy,
            roadmapPage: live.roadmapPage.copy,
            libraryPage: live.libraryPage.copy,
            navigation: live.navigation.copy,
            siteSettings: live.siteSettings.copy,
            publication: [...live.publication.values()].map((entry) => entry.copy),
        };
    };

    return { current, read, refresh, status };
};
