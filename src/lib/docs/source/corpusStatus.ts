import type { DocsCorpusStatus, DocsPointer } from './pointer.ts';

/**
 * GET /api/docs/corpus: the docs corpus the site serves against the one
 * current.json names, for an uptime check (src/app/api/docs/corpus/route.ts).
 * `status` brings the pointer up to date first (docsCorpusStatus in
 * source.ts), so a probe moves the site to a new version, or logs the
 * refusal of a bad one again, inside its own request. The answer is
 * `{ live_version, pointer_version, fallback }`: 200 while the site serves a
 * version and it is the one current.json names (in DOCS_CORPUS_DIR mode, the
 * directory's version), else 503. It is never cached, and the route logs
 * nothing of its own.
 */

/** The pointer's status after its check, when one is due or running. */
export const pointerStatus = async (pointer: DocsPointer): Promise<DocsCorpusStatus> => {
    await pointer.refresh();

    return pointer.status();
};

export const isServing = (status: DocsCorpusStatus): boolean =>
    status.live_version !== null && !status.fallback;

export const createDocsCorpusHandler =
    (status: () => Promise<DocsCorpusStatus>) => async (): Promise<Response> => {
        const answer = await status();

        return Response.json(answer, {
            status: isServing(answer) ? 200 : 503,
            headers: { 'Cache-Control': 'no-store' },
        });
    };
