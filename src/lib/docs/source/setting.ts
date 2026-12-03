/**
 * Where the docs corpus comes from: `DOCS_BUCKET` names the docs bucket, else
 * `DOCS_CORPUS_DIR` names a corpus directory, else there is none and every
 * docs route answers 503. It imports nothing, so the proxy can use it.
 */
export type DocsCorpusSetting = { bucket: string } | { dir: string } | null;

export const docsCorpusSetting = (env: NodeJS.ProcessEnv = process.env): DocsCorpusSetting => {
    if (env.DOCS_BUCKET) {
        return { bucket: env.DOCS_BUCKET };
    }

    return env.DOCS_CORPUS_DIR ? { dir: env.DOCS_CORPUS_DIR } : null;
};

export const DOCS_UNCONFIGURED = 'set DOCS_BUCKET or DOCS_CORPUS_DIR to serve the docs';

// Next bundles the proxy and each route apart, each with its own copy of
// this module, so the flag lives on globalThis: one line per process.
const WARNED = Symbol.for('dfo.docs.unconfiguredWarned');

/**
 * The answer of a docs route while no corpus is set. The first one in a
 * process logs a `docs_corpus_unconfigured` line.
 */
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
