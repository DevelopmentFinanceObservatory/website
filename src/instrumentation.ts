import * as Sentry from '@sentry/nextjs';

// The longest register() waits for the docs corpus to load. A load on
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

    const { apisAddressProblem } = await import('./lib/proxy/apisAddress');
    const addressProblem = apisAddressProblem(process.env);

    if (addressProblem) {
        if (process.env.NODE_ENV === 'production') {
            throw new Error(addressProblem);
        }

        console.warn(addressProblem);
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

    const { componentAccountsEnabled, recordComponentAccountsServed } =
        await import('./lib/auth/componentAccounts');
    const { visitorTokensEnabled } = await import('./lib/tokens/sign');

    if (visitorTokensEnabled() && !componentAccountsEnabled()) {
        // A visitor token lets an account create components in dfo-apis, so a
        // server that signs one must have recorded, below, that deleting the
        // account asks dfo-apis to delete them.
        throw new Error(
            'V2_VISITOR_TOKENS_ENABLED is on while V2_COMPONENT_ACCOUNTS_ENABLED is off. ' +
                'Visitor tokens let an account create components, which its deletion must remove. ' +
                'Turn both on, or turn V2_VISITOR_TOKENS_ENABLED off.',
        );
    }

    const { keysCountedUpstream } = await import('./lib/apiKeys/usage');

    if (keysCountedUpstream() && !componentAccountsEnabled()) {
        // A key sent on to dfo-apis creates components for its account, as a
        // visitor token does.
        throw new Error(
            'V2_API_KEYS_UPSTREAM_ENABLED is on while V2_COMPONENT_ACCOUNTS_ENABLED is off. ' +
                'A key sent on to dfo-apis lets its account create components, which its deletion must remove. ' +
                'Turn both on, or turn V2_API_KEYS_UPSTREAM_ENABLED off.',
        );
    }

    const { introspectionSettings } = await import('./lib/apiKeys/introspection');

    if (introspectionSettings(process.env) && !componentAccountsEnabled()) {
        // With these set dfo-apis takes an API key sent straight to it, which
        // lets the key's account create components as a visitor token does.
        throw new Error(
            'API_KEY_INTROSPECTION_ACCOUNTS and API_KEY_INTROSPECTION_AUDIENCE are set while ' +
                'V2_COMPONENT_ACCOUNTS_ENABLED is off. A key sent straight to dfo-apis lets an ' +
                'account create components, which its deletion must remove. Turn ' +
                'V2_COMPONENT_ACCOUNTS_ENABLED on, or unset both.',
        );
    }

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
        // With component accounts on, the record below cannot be written, so
        // no server may serve.
        if (process.env.NODE_ENV === 'production' || componentAccountsEnabled()) {
            throw error;
        }

        console.warn(
            `[db] ${message} -- requests that touch the database will fail until this is fixed.`,
        );
        return;
    }

    if (connection.kind === 'cloud-sql') {
        const { stream } = await connectCloudSqlRuntime(connection);
        setCloudSqlRuntimeStream(stream);
    }

    if (componentAccountsEnabled()) {
        // From the first server started with component accounts on, every
        // account deletion must ask dfo-apis to delete the account's
        // components, even after the setting is turned off. The record that
        // says so is written here because Next serves no request until
        // register() resolves: it is committed before this server can sign a
        // visitor token or serve a component page. A failed write rejects
        // register() in every environment. Next keeps that rejection, so the
        // process stays up in production, answers every request with 500 and
        // fails the startup probe.
        const { db } = await import('./lib/db');

        await recordComponentAccountsServed(db);
    }
}

// Server-side render/route errors, reported with the request they broke.
export const onRequestError = Sentry.captureRequestError;
