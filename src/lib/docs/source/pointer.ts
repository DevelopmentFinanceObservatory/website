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
 * (`@fumadocs/local-md` drops a page it cannot parse with one log line), and
 * every page compiles. Only then does the reference move and the replaced
 * version's directory go. Any failure keeps the live version and logs one
 * `docs_corpus_refused` line at ERROR, which the alert policy matches.
 *
 * Nothing is read until the first docs request, so a bucket outage costs
 * /docs alone. With no live version yet, each request waits for a check and
 * fails when it does.
 */

export const POINTER_OBJECT = 'current.json';

export const CHECK_INTERVAL_MS = 60_000;

const pointerSchema = z.object({
    // The site reads contract version 1 only, and keeps the live version
    // when a pointer names another.
    contract_version: z.literal(1),
    version: z.string().regex(/^[\w.-]+$/),
    archive: z.string().min(1),
    sha256: z.string().regex(/^[0-9a-f]{64}$/),
});

type Pointer = z.infer<typeof pointerSchema>;

type Live = { corpus: DocsCorpus; dir: string };

export type DocsPointerOptions = {
    bucket: DocsBucket;
    /** Opens the corpus unpacked in a directory (openDocsCorpus). */
    open: (dir: string) => Promise<DocsCorpus>;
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
    intervalMs = CHECK_INTERVAL_MS,
    now = Date.now,
    tmpRoot = tmpdir(),
    log = logLine,
}: DocsPointerOptions): DocsPointer => {
    let live: Live | undefined;
    let checkedAt = Number.NEGATIVE_INFINITY;
    let running: Promise<void> | undefined;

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

    const readPointer = async (): Promise<Pointer> => {
        const raw = await bucket.read(POINTER_OBJECT);

        if (!raw) {
            throw new Error(`the bucket holds no ${POINTER_OBJECT}`);
        }

        return pointerSchema.parse(JSON.parse(Buffer.from(raw).toString('utf8')));
    };

    const load = async (pointer: Pointer): Promise<Live> => {
        const archive = await bucket.read(pointer.archive);

        if (!archive) {
            throw new Error(`${pointer.archive} does not exist`);
        }

        if (createHash('sha256').update(archive).digest('hex') !== pointer.sha256) {
            throw new Error(`${pointer.archive} does not match the SHA-256 in ${POINTER_OBJECT}`);
        }

        const dir = await mkdtemp(path.join(tmpRoot, `dfo-docs-${pointer.version}-`));

        try {
            const files = unpackCorpusArchive(archive, dir);
            const markdown = files.filter((file) => file.endsWith('.md')).length;
            const corpus = await open(dir);

            if (corpus.version !== pointer.version) {
                throw new Error(
                    `the archive holds version ${corpus.version}, the pointer names ${pointer.version}`,
                );
            }

            const pages = corpus.source.getPages();

            if (pages.length !== markdown) {
                throw new Error(`${pages.length} of ${markdown} .md files loaded as pages`);
            }

            await Promise.all(pages.map((page) => page.data.load()));

            return { corpus, dir };
        } catch (error) {
            await rm(dir, { recursive: true, force: true });
            throw error;
        }
    };

    const run = async () => {
        checkedAt = now();

        let pointer: Pointer;

        try {
            pointer = await readPointer();
        } catch (error) {
            refuse('pointer', undefined, error);

            return;
        }

        if (pointer.version === live?.corpus.version) {
            return;
        }

        const started = now();
        let next: Live;

        try {
            next = await load(pointer);
        } catch (error) {
            refuse('version', pointer.version, error);

            return;
        }

        const replaced = live;

        live = next;
        log({
            severity: 'INFO',
            message: 'docs_corpus_loaded',
            bucket: bucket.location,
            version: pointer.version,
            previous_version: replaced?.corpus.version ?? null,
            pages: next.corpus.source.getPages().length,
            load_ms: now() - started,
        });

        // Every page of the replaced version is compiled and held in memory,
        // so requests still rendering it need nothing from its directory.
        if (replaced) {
            await rm(replaced.dir, { recursive: true, force: true }).catch(() => undefined);
        }
    };

    const check = (): Promise<void> => {
        running ??= run().finally(() => {
            running = undefined;
        });

        return running;
    };

    return {
        check,
        current: async () => {
            if (!live) {
                await check();
            } else if (now() - checkedAt >= intervalMs) {
                // The live version answers this request; the check runs beside it.
                void check();
            }

            if (!live) {
                throw new Error(`no docs corpus could be loaded from ${bucket.location}`);
            }

            return live.corpus;
        },
    };
};
