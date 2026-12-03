import { createHash } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { z } from 'zod';

import { unpackCorpusArchive } from './archive.ts';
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
 * every page compiles, and `prepare` passes. Only then does the reference move and the replaced
 * version's directory go. Any failure keeps the live version and logs one
 * `docs_corpus_refused` line at ERROR, which the alert policy matches. A
 * refused archive, known by its SHA-256, is not downloaded again within the
 * check interval.
 *
 * Nothing is read until the first docs request, so a bucket outage costs
 * /docs alone. An instance with no live version that cannot load the version
 * the pointer names loads the pointer's `previous` version instead, at its
 * place in the contract's layout (`versions/<version>/`). The pointer carries
 * no SHA-256 for that version, so its archive passes every check but that
 * one. When neither loads, requests fail at once until the check interval has
 * passed, and the next request checks again.
 */

export const POINTER_OBJECT = 'current.json';

export const CHECK_INTERVAL_MS = 60_000;

const VERSION = /^[\w.-]+$/;

const pointerSchema = z.object({
    // The site reads contract version 1 only, and keeps the live version
    // when a pointer names another.
    contract_version: z.literal(1),
    version: z.string().regex(VERSION),
    archive: z.string().min(1),
    sha256: z.string().regex(/^[0-9a-f]{64}$/),
    files: z.string().min(1),
});

// Read apart from the rest of the pointer, so a pointer the site refuses
// (another contract version, say) can still name the version to fall back to.
const previousSchema = z.object({ previous: z.string().regex(VERSION) });

/** A version to load: the pointer's, or its `previous` with no SHA-256. */
type Target = { version: string; archive: string; files: string; sha256?: string };

type Live = { corpus: DocsCorpus; dir: string; files: string };

/** The previous version's objects, at their place in the contract's layout. */
const versionTarget = (version: string): Target => ({
    version,
    archive: `versions/${version}/corpus.tar.gz`,
    files: `versions/${version}/files/`,
});

export type DocsPointerOptions = {
    bucket: DocsBucket;
    /** Opens the corpus unpacked in a directory (openDocsCorpus). */
    open: (dir: string) => Promise<DocsCorpus>;
    /** Runs on every opened corpus before it goes live, and refuses the
     *  version by throwing (source.ts renders every page here). */
    prepare?: (corpus: DocsCorpus) => void | Promise<void>;
    intervalMs?: number;
    now?: () => number;
    /** Where version directories go; the system's temporary directory by default. */
    tmpRoot?: string;
    log?: (line: Record<string, unknown>) => void;
};

export type DocsPointer = {
    /** The live corpus, after a check when none is live yet. */
    current: () => Promise<DocsCorpus>;
    /** Runs a check now, or joins the one running. Never rejects. */
    check: () => Promise<void>;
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
    let checkedAt = Number.NEGATIVE_INFINITY;
    let running: Promise<void> | undefined;
    // The archive last refused for its content, and when.
    let refused: { sha256: string; at: number } | undefined;

    const refuse = (stage: string, version: string | undefined, error: unknown) =>
        log({
            severity: 'ERROR',
            message: 'docs_corpus_refused',
            stage,
            bucket: bucket.location,
            version: version ?? null,
            live_version: live?.corpus.version ?? null,
            reason: reasonOf(error),
        });

    const readPointer = async (): Promise<unknown> => {
        const raw = await bucket.read(POINTER_OBJECT);

        if (!raw) {
            throw new Error(`the bucket holds no ${POINTER_OBJECT}`);
        }

        return JSON.parse(Buffer.from(raw).toString('utf8'));
    };

    const load = async (target: Target): Promise<Live> => {
        const archive = await bucket.read(target.archive);

        if (!archive) {
            throw new Error(`${target.archive} does not exist`);
        }

        if (
            target.sha256 !== undefined &&
            createHash('sha256').update(archive).digest('hex') !== target.sha256
        ) {
            throw new Error(`${target.archive} does not match the SHA-256 in ${POINTER_OBJECT}`);
        }

        const dir = await mkdtemp(path.join(tmpRoot, `dfo-docs-${target.version}-`));

        try {
            const files = unpackCorpusArchive(archive, dir);
            const markdown = files.filter((file) => file.endsWith('.md')).length;
            const corpus = await open(dir);

            if (corpus.version !== target.version) {
                throw new Error(
                    `the archive holds version ${corpus.version}, the pointer names ${target.version}`,
                );
            }

            const pages = corpus.source.getPages();

            if (pages.length !== markdown) {
                throw new Error(`${pages.length} of ${markdown} .md files loaded as pages`);
            }

            await Promise.all(pages.map((page) => page.data.load()));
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

        if (live || !previous.success) {
            return undefined;
        }

        try {
            const next = await load(versionTarget(previous.data.previous));

            loaded(next, started, true);

            return next;
        } catch (error) {
            refuse('previous', previous.data.previous, error);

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
        } catch (error) {
            refuse('pointer', undefined, error);
            await fallBack(raw, started);

            return;
        }

        if (pointer.version === live?.corpus.version) {
            return;
        }

        if (refused?.sha256 === pointer.sha256 && now() - refused.at < intervalMs) {
            return;
        }

        let next: Live;

        try {
            next = await load(pointer);
        } catch (error) {
            refused = { sha256: pointer.sha256, at: now() };
            refuse('version', pointer.version, error);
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

    return {
        check,
        current: async () => (await currentLive()).corpus,
        files: async () => (await currentLive()).files,
    };
};
