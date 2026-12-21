import * as Sentry from '@sentry/nextjs';

// The longest register() waits for the docs corpus to load, and the startup
// read of the CMS copy runs inside the same wait. A load on
// startup CPU takes 2 to 5 s. While register() waits, the startup probe keeps
// the instance out of traffic, and during a scale-out Cloud Run queues
// requests only for the greater of 10 s or 3.5 times the average startup
// time, so 8 s leaves room for the rest of startup (the Cloud SQL connector)
// inside that 10 s. A slower load continues after the server starts.
const DOCS_LOAD_WAIT_MS = 8_000;

/**
 * Runs once per server instance, before it serves its first request (see
 * node_modules/next/dist/docs/01-app/02-guides/instrumentation.md). This is
 * where the runtime's Cloud SQL connection gets set up -- never at module
 * import, so `next build` (NODE_ENV=production, no DB env at all) never
 * throws.
 *
 * `register()` runs in every runtime Next.js supports; the connector is
 * Node-only, so everything below is gated on NEXT_RUNTIME and the node-only
 * module is imported dynamically inside that branch, per the docs' guidance
 * on importing runtime-specific code.
 */
export async function register(): Promise<void> {
    // Sentry first, whichever runtime — it has to be up before anything it
    // should catch (the Cloud SQL setup below included).
    if (process.env.NEXT_RUNTIME === 'edge') {
        await import('../sentry.edge.config');
    }

    if (process.env.NEXT_RUNTIME !== 'nodejs') {
        return;
    }

    await import('../sentry.server.config');

    const { registerRequestLogging } = await import('./lib/proxy/requestLog');
    registerRequestLogging();

    const { assertTrustedHops } = await import('./lib/proxy/caller');

    try {
        assertTrustedHops(process.env);
    } catch (error) {
        // A malformed TRUSTED_PROXY_HOPS would key every client's rate limit
        // and caller digest wrongly; refuse to start in production. In dev
        // the per-call handling in lib/proxy/caller logs it instead.
        if (process.env.NODE_ENV === 'production') {
            throw error;
        }

        console.warn(error instanceof Error ? error.message : String(error));
    }

    const { searchApiBase } = await import('./lib/searchApi');

    try {
        searchApiBase();
    } catch (error) {
        // Without it every search, datasets and graph call fails, so a
        // production server refuses to start. In dev those calls throw the
        // same error at first use.
        if (process.env.NODE_ENV === 'production') {
            throw error;
        }

        console.warn(error instanceof Error ? error.message : String(error));
    }

    const { startCmsCopy } = await import('./lib/cms/loader');
    let cmsRead: Promise<void> | undefined;

    try {
        // Reads Sanity beside the docs load below, so a new instance answers
        // its first request with Sanity's copy. The read gives up after
        // DOCS_LOAD_WAIT_MS, not the 3 s of a later read, because the docs
        // load holds the event loop for seconds and a timer that fires
        // meanwhile would abort an answer that has arrived. A read that fails
        // or times out logs cms_copy_read_failed and leaves the instance on
        // the copy it started from, and the first render a minute after the
        // read started reads again.
        cmsRead = startCmsCopy(DOCS_LOAD_WAIT_MS);
    } catch (error) {
        // Without a copy to start from (the snapshot pnpm build writes, or
        // CMS_COPY_FILE) every page fails. Next answers every request with
        // 500 after register() throws, so a production server exits, and
        // the revision fails to start. In dev each page shows the same error.
        if (process.env.NODE_ENV === 'production') {
            console.error(error);
            process.exit(1);
        }

        console.warn(error instanceof Error ? error.message : String(error));
    }

    const { DOCS_UNCONFIGURED, docsCorpusSetting } = await import('./lib/docs/source/setting');

    if (!docsCorpusSetting()) {
        // Without a corpus every docs route answers 503, so a production
        // server refuses to start. In dev the rest of the site works.
        if (process.env.NODE_ENV === 'production') {
            throw new Error(DOCS_UNCONFIGURED);
        }

        console.warn(DOCS_UNCONFIGURED);
    } else {
        // Loads the served corpus and builds its search index before the
        // server takes requests. Next opens the port first but holds every
        // request until register() resolves, and the service's HTTP startup
        // probe (dfo-infra, cloud-run-service startup_http_probe) passes
        // only then, so the load runs on startup CPU rather than the
        // throttled CPU of an idle instance (cpu_idle). The wait ends after
        // DOCS_LOAD_WAIT_MS so a stalled bucket read cannot hold the
        // instance out of traffic, and a failure or a timeout warns. After a
        // timeout the load keeps running and the first docs request waits
        // for it. After a failure with DOCS_BUCKET, docs requests answer 500
        // until the pointer's 60 s check interval has passed, whether or not
        // the bucket has recovered, and the first request after that loads
        // again. After a failure with DOCS_CORPUS_DIR, the first docs request
        // opens the directory again.
        const { docsCorpus } = await import('./lib/docs/source/source');
        const { awaitDocsWarmup } = await import('./lib/docs/source/warmup');

        await awaitDocsWarmup(docsCorpus, DOCS_LOAD_WAIT_MS);
    }

    await cmsRead;

    const { tagSecrets } = await import('./lib/auth/keyTag');
    const { keysEnabled } = await import('./lib/proxy/keysSwitch');

    try {
        tagSecrets();
    } catch (error) {
        // Without the key tag secrets no key can be made or checked, so every
        // keyed call would be a 401; a production server with keys on refuses
        // to start. With keys off (API_KEYS_ENABLED) every call is anonymous,
        // so the server starts and warns. In dev, keys are refused and the
        // rest of the site works.
        if (process.env.NODE_ENV === 'production' && keysEnabled()) {
            throw error;
        }

        console.warn(error instanceof Error ? error.message : String(error));
    }

    const { checkVisitorKey } = await import('./lib/proxy/visitor');
    checkVisitorKey(process.env.NODE_ENV === 'production');

    const { resolveRuntimeConnection, connectCloudSqlRuntime, setCloudSqlRuntimeStream } =
        await import('../db/connection');

    let connection;

    try {
        connection = resolveRuntimeConnection();
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error);

        // A misconfigured production deploy should fail to start rather
        // than serve requests that can never reach a database. In dev,
        // throwing here would kill `next dev`'s server on every reload, so
        // warn and let src/lib/db/index.ts's pool fail requests instead.
        if (process.env.NODE_ENV === 'production') {
            throw error;
        }

        console.warn(
            `[db] ${message} -- requests that touch the database will fail until this is fixed.`,
        );
        return;
    }

    if (connection.kind !== 'cloud-sql') {
        return;
    }

    const { stream } = await connectCloudSqlRuntime(connection);
    setCloudSqlRuntimeStream(stream);
}

// Server-side render/route errors, reported with the request they broke.
export const onRequestError = Sentry.captureRequestError;
