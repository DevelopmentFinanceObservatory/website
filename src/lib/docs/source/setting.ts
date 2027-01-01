/** `DOCS_BUCKET` wins over `DOCS_CORPUS_DIR`. It imports nothing, so the proxy can use it. */
export type DocsCorpusSetting = { bucket: string } | { dir: string } | null;

export const docsCorpusSetting = (env: NodeJS.ProcessEnv = process.env): DocsCorpusSetting => {
    if (env.DOCS_BUCKET) {
        return { bucket: env.DOCS_BUCKET };
    }

    return env.DOCS_CORPUS_DIR ? { dir: env.DOCS_CORPUS_DIR } : null;
};

export const DOCS_UNCONFIGURED = 'set DOCS_BUCKET or DOCS_CORPUS_DIR to serve the docs';

// Next bundles the proxy and each route apart, each with its own copy of this module, so the flag
// lives on globalThis.
const WARNED = Symbol.for('dfo.docs.unconfiguredWarned');

/** Logs once per process. */
export const docsUnconfiguredResponse = (): Response => {
    const flags = globalThis as { [WARNED]?: true };

    if (!flags[WARNED]) {
        flags[WARNED] = true;
        console.error(
            JSON.stringify({
                severity: 'ERROR',
                message: 'docs_corpus_unconfigured',
                reason: DOCS_UNCONFIGURED,
            }),
        );
    }

    return new Response('The docs are unavailable.', {
        status: 503,
        headers: {
            'Content-Type': 'text/plain; charset=utf-8',
            'Cache-Control': 'no-store',
        },
    });
};
