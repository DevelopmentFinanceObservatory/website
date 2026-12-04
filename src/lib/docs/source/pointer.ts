import { createHash } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setImmediate as yieldToEventLoop } from 'node:timers/promises';

import { z } from 'zod';

import { MAX_ARCHIVE_BYTES, unpackCorpusArchive } from './archive.ts';
import type { DocsBucket } from './bucket.ts';
import type { DocsCorpus } from './source.ts';

/**
 * The corpus version the bucket's `current.json` names, held by reference
 * and replaced whole (docs corpus contract, "Published versions").
 *
 * A docs request that finds the pointer older than the check interval starts
 * one check and goes on serving the live version; requests that arrive while
 * a check runs share it. The check runs inside a request because Cloud Run
 * throttles the CPU between requests, so a timer cannot be trusted to fire.
 *
 * A new version is unpacked into its own directory under the system's
 * temporary directory, opened, and checked before it is served: the archive
 * matches the pointer's SHA-256, every `.md` file became a page
 * (`@fumadocs/local-md` drops a page it cannot parse with one log line),
 * every page compiles (those of a held blog included), and `prepare` passes.
 * Only then does the reference move and the replaced version's directory
 * go. Any failure keeps the live version and logs one `docs_corpus_refused`
 * line at ERROR, which the alert policy matches. A refused archive, known by
 * its SHA-256, is not downloaded again while the pointer names it, and each
 * check logs its refusal again with the same reason, so the alert stays open
 * until the pointer names another version. A failure to read the bucket is
 * not a refusal of the version, and the next check tries again.
 *
 * Nothing is read until the first docs request, so a bucket outage costs
 * /docs alone. An instance with no live version that cannot load the version
 * the pointer names loads the pointer's `previous` version instead, at its
 * place in the contract's layout (`versions/<version>/`). Its archive is
 * checked against the pointer's `previous_sha256` when the pointer carries
 * one. When neither loads, requests fail at once until the check interval has
 * passed, and the next request checks again.
 */

export const POINTER_OBJECT = 'current.json';

export const CHECK_INTERVAL_MS = 60_000;

// The pointer is a few hundred bytes (352 in a real bucket).
const MAX_POINTER_BYTES = 8 * 1024;

// The contract's version format: a UTC timestamp and the short commit.
const VERSION = /^\d{8}T\d{6}Z-[0-9a-f]{7}$/;

const SHA256 = /^[0-9a-f]{64}$/;

const archiveOf = (version: string) => `versions/${version}/corpus.tar.gz`;
const filesOf = (version: string) => `versions/${version}/files/`;

const pointerSchema = z
    .object({
        // The site reads contract version 1 only, and keeps the live version
        // when a pointer names another.
        contract_version: z.literal(1),
        version: z.string().regex(VERSION),
        archive: z.string(),
        sha256: z.string().regex(SHA256),
        files: z.string(),
        previous_sha256: z.string().regex(SHA256).nullish(),
    })
    // The layout is fixed by the contract, so the site derives both locations
    // from the version and refuses a pointer that names others.
    .refine(
        (pointer) =>
            pointer.archive === archiveOf(pointer.version) &&
            pointer.files === filesOf(pointer.version),
        { error: 'archive and files must be the locations the contract derives from version' },
    );

// Read apart from the rest of the pointer, so a pointer the site refuses
// (another contract version, say) can still name the version to fall back to.
const previousSchema = z.object({
    previous: z.string().regex(VERSION),
    previous_sha256: z.string().regex(SHA256).nullish(),
});

/** A version to load: the pointer's, or its `previous`. */
type Target = { version: string; archive: string; files: string; sha256?: string };

type Live = { corpus: DocsCorpus; dir: string; files: string };

/** A version's objects, at their place in the contract's layout. */
const versionTarget = (version: string, sha256?: string): Target => ({
    version,
    archive: archiveOf(version),
    files: filesOf(version),
    sha256,
});

/** A fault in the version itself, as opposed to a failure to read the bucket:
 *  the same bytes fail the same way, so the pointer does not retry them. */
class VersionRefused extends Error {
    override name = 'VersionRefused';
}

export type DocsPointerOptions = {
    bucket: DocsBucket;
    /** Opens the corpus unpacked in a directory (openDocsCorpus). */
    open: (dir: string) => Promise<DocsCorpus>;
    /** Runs on every opened corpus before it goes live, and refuses the
     *  version by throwing or rejecting (source.ts's prepareCorpusWith
     *  renders every page body and builds the search index here). */
    prepare?: (corpus: DocsCorpus) => void | Promise<void>;
    intervalMs?: number;
    now?: () => number;
    /** Where version directories go; the system's temporary directory by default. */
    tmpRoot?: string;
    log?: (line: Record<string, unknown>) => void;
};

/** What the site serves against what current.json names. */
export type DocsCorpusStatus = {
    /** The version the site serves, or null when it has none. */
    live_version: string | null;
    /** The version current.json named at the last check, or null when it
     *  could not be read (or in DOCS_CORPUS_DIR mode, which has no pointer). */
    pointer_version: string | null;
    /** True when the site serves a version other than the one current.json
     *  names: it refused that version, or could not read the pointer. */
    fallback: boolean;
};

export type DocsPointer = {
    /** The live corpus, after a check when none is live yet. */
    current: () => Promise<DocsCorpus>;
    /** Runs a check now, or joins the one running. Never rejects. */
    check: () => Promise<void>;
    /** Joins the running check, or runs one when the check interval has
     *  passed since the last; otherwise does nothing, so calls inside the
     *  interval read nothing from the bucket. Never rejects. */
    refresh: () => Promise<void>;
    /** The state after the last check. */
    status: () => DocsCorpusStatus;
    /** The object prefix of the live version's `files/`, after a check when
     *  none is live yet. */
    files: () => Promise<string>;
};

const logLine = (line: Record<string, unknown>) => {
    const text = JSON.stringify(line);

    if (line.severity === 'ERROR') {
        console.error(text);
    } else {
        console.log(text);
    }
};

const reasonOf = (error: unknown): string =>
    error instanceof z.ZodError
        ? z.prettifyError(error)
        : error instanceof Error
          ? error.message
          : String(error);

export const createDocsPointer = ({
    bucket,
    open,
    prepare,
    intervalMs = CHECK_INTERVAL_MS,
    now = Date.now,
    tmpRoot = tmpdir(),
    log = logLine,
}: DocsPointerOptions): DocsPointer => {
    let live: Live | undefined;
    // The version current.json named at the last check; null until a check
    // reads it, and after one that cannot.
    let pointerVersion: string | null = null;
    let checkedAt = Number.NEGATIVE_INFINITY;
    let running: Promise<void> | undefined;
    // The archives refused for their content, by SHA-256, with the reason.
    // A fallback to `previous` is keyed by its version, which fixes its
    // archive.
    const refused = new Map<string, string>();

    const refuse = (stage: string, version: string | undefined, reason: string) =>
        log({
            severity: 'ERROR',
            message: 'docs_corpus_refused',
            stage,
            bucket: bucket.location,
            version: version ?? null,
            live_version: live?.corpus.version ?? null,
            reason,
        });

    const readPointer = async (): Promise<unknown> => {
        const raw = await bucket.read(POINTER_OBJECT, MAX_POINTER_BYTES);

        if (!raw) {
            throw new Error(`the bucket holds no ${POINTER_OBJECT}`);
        }

        return JSON.parse(Buffer.from(raw).toString('utf8'));
    };

    const load = async (target: Target): Promise<Live> => {
        const archive = await bucket.read(target.archive, MAX_ARCHIVE_BYTES);

        if (!archive) {
            throw new Error(`${target.archive} does not exist`);
        }

        try {
            return await unpack(target, archive);
        } catch (error) {
            throw new VersionRefused(reasonOf(error), { cause: error });
        }
    };

    const unpack = async (target: Target, archive: Uint8Array): Promise<Live> => {
        if (
            target.sha256 !== undefined &&
            createHash('sha256').update(archive).digest('hex') !== target.sha256
        ) {
            throw new Error(`${target.archive} does not match its SHA-256 in ${POINTER_OBJECT}`);
        }

        const dir = await mkdtemp(path.join(tmpRoot, `dfo-docs-${target.version}-`));

        try {
            const files = await unpackCorpusArchive(archive, dir);
            const markdown = files.filter((file) => file.endsWith('.md')).length;
            const corpus = await open(dir);

            if (corpus.version !== target.version) {
                throw new Error(
                    `the archive holds version ${corpus.version}, the pointer names ${target.version}`,
                );
            }

            // Counted and compiled before the blog hold, which leaves a
            // draft-only tech-blog folder out of `source` (source.ts), so a
            // held page that does not compile refuses this version too.
            if (corpus.parsedPages.length !== markdown) {
                throw new Error(
                    `${corpus.parsedPages.length} of ${markdown} .md files loaded as pages`,
                );
            }

            // One page at a time, yielding after each: compiling is CPU work on
            // the request thread, and `Promise.all` would run it as one stretch.
            for (const page of corpus.parsedPages) {
                await page.load();
                await yieldToEventLoop();
            }

            await prepare?.(corpus);

            return { corpus, dir, files: target.files };
        } catch (error) {
            await rm(dir, { recursive: true, force: true });
            throw error;
        }
    };

    const loaded = (next: Live, started: number, fallback: boolean) => {
        const replaced = live;

        live = next;
        log({
            severity: 'INFO',
            message: 'docs_corpus_loaded',
            bucket: bucket.location,
            version: next.corpus.version,
            previous_version: replaced?.corpus.version ?? null,
            // True when the pointer's own version was refused and this is the
            // version the pointer names as `previous`.
            fallback,
            pages: next.corpus.source.getPages().length,
            load_ms: now() - started,
        });

        return replaced;
    };

    // With no live version, the version the pointer names as `previous`.
    const fallBack = async (raw: unknown, started: number): Promise<Live | undefined> => {
        const previous = previousSchema.safeParse(raw);

        if (live || !previous.success || refused.has(previous.data.previous)) {
            return undefined;
        }

        try {
            const next = await load(
                versionTarget(previous.data.previous, previous.data.previous_sha256 ?? undefined),
            );

            loaded(next, started, true);

            return next;
        } catch (error) {
            const reason = reasonOf(error);

            if (error instanceof VersionRefused) {
                refused.set(previous.data.previous, reason);
            }

            refuse('previous', previous.data.previous, reason);

            return undefined;
        }
    };

    const run = async () => {
        checkedAt = now();

        const started = now();
        let raw: unknown;
        let pointer: z.infer<typeof pointerSchema>;

        try {
            raw = await readPointer();
            pointer = pointerSchema.parse(raw);
            pointerVersion = pointer.version;
        } catch (error) {
            pointerVersion = null;
            refuse('pointer', undefined, reasonOf(error));
            await fallBack(raw, started);

            return;
        }

        if (pointer.version === live?.corpus.version) {
            return;
        }

        // A refused archive stays refused until the pointer names another,
        // and is not read again. Each check logs the refusal again, so the
        // alert on these lines stays open while the pointer names it; an
        // instance with no live version still tries the previous one.
        const cached = refused.get(pointer.sha256);

        if (cached !== undefined) {
            refuse('version', pointer.version, cached);
            await fallBack(raw, started);

            return;
        }

        let next: Live;

        try {
            next = await load(pointer);
        } catch (error) {
            const reason = reasonOf(error);

            if (error instanceof VersionRefused) {
                refused.set(pointer.sha256, reason);
            }

            refuse('version', pointer.version, reason);
            await fallBack(raw, started);

            return;
        }

        const replaced = loaded(next, started, false);

        // Every page of the replaced version is compiled and held in memory,
        // so requests still rendering it need nothing from its directory.
        if (replaced) {
            await rm(replaced.dir, { recursive: true, force: true }).catch((error: unknown) =>
                // Cloud Run's /tmp is memory, so a directory left behind holds
                // a corpus's worth of it until the instance stops.
                log({
                    severity: 'WARNING',
                    message: 'docs_corpus_cleanup_failed',
                    dir: replaced.dir,
                    version: replaced.corpus.version,
                    reason: reasonOf(error),
                }),
            );
        }
    };

    const check = (): Promise<void> => {
        running ??= run().finally(() => {
            running = undefined;
        });

        return running;
    };

    const currentLive = async (): Promise<Live> => {
        if (!live) {
            // A request after a failed check fails at once until the interval
            // has passed, so each one does not redo a full load.
            if (running || now() - checkedAt >= intervalMs) {
                await check();
            }
        } else if (now() - checkedAt >= intervalMs) {
            // The live version answers this request; the check runs beside it.
            void check();
        }

        if (!live) {
            throw new Error(`no docs corpus could be loaded from ${bucket.location}`);
        }

        return live;
    };

    const refresh = (): Promise<void> =>
        running ?? (now() - checkedAt >= intervalMs ? check() : Promise.resolve());

    const status = (): DocsCorpusStatus => ({
        live_version: live?.corpus.version ?? null,
        pointer_version: pointerVersion,
        fallback: live !== undefined && live.corpus.version !== pointerVersion,
    });

    return {
        check,
        refresh,
        status,
        current: async () => (await currentLive()).corpus,
        files: async () => (await currentLive()).files,
    };
};
