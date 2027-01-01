import * as Sentry from '@sentry/nextjs';

// During a scale-out Cloud Run queues requests only for the greater of 10 s or 3.5 times the
// average startup time, so 8 s leaves room for the rest of startup. A slower load continues after
// the server starts.
const DOCS_LOAD_WAIT_MS = 8_000;

/**
 * The Cloud SQL connection is set up here and never at module import, so `next build`, which has no
 * database settings, does not throw.
 */
export async function register(): Promise<void> {
    if (process.env.NEXT_RUNTIME === 'edge') {
        await import('../sentry.edge.config');
    }

    if (process.env.NEXT_RUNTIME !== 'nodejs') {
        return;
    }

    // Sentry first, so that it catches a failure in the setup below.
    await import('../sentry.server.config');

    const { registerRequestLogging } = await import('./lib/proxy/requestLog');
    registerRequestLogging();

    const { assertTrustedHops } = await import('./lib/proxy/caller');

    try {
        assertTrustedHops(process.env);
    } catch (error) {
        // A malformed TRUSTED_PROXY_HOPS would key every client's rate limit and caller digest
        // wrongly.
        if (process.env.NODE_ENV === 'production') {
            throw error;
        }

        console.warn(error instanceof Error ? error.message : String(error));
    }

    const { searchApiBase } = await import('./lib/searchApi');

    try {
        searchApiBase();
    } catch (error) {
        // Without it every search, datasets and graph call fails.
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
        // Without a corpus every docs route answers 503.
        if (process.env.NODE_ENV === 'production') {
            throw new Error(DOCS_UNCONFIGURED);
        }

        console.warn(DOCS_UNCONFIGURED);
    } else {
        // Next holds every request, the startup probe's included, until register() resolves, so the
        // corpus loads on startup CPU and not on an idle instance's throttled CPU. The wait is
        // bounded so that a stalled bucket read cannot keep the instance out of traffic.
        const { docsCorpus } = await import('./lib/docs/source/source');
        const { awaitDocsWarmup } = await import('./lib/docs/source/warmup');

        await awaitDocsWarmup(docsCorpus, DOCS_LOAD_WAIT_MS);
    }

    const { tagSecrets } = await import('./lib/auth/keyTag');
    const { keysEnabled } = await import('./lib/proxy/keysSwitch');

    try {
        tagSecrets();
    } catch (error) {
        // Without the secrets every keyed call would be a 401. With keys off every call is
        // anonymous, so the server starts.
        if (process.env.NODE_ENV === 'production' && keysEnabled()) {
            throw error;
        }

        console.warn(error instanceof Error ? error.message : String(error));
    }

    const { introspectionSettings } = await import('./lib/apiKeys/introspection');

    if (
        process.env.NODE_ENV === 'production' &&
        keysEnabled() &&
        !introspectionSettings(process.env)
    ) {
        // dfo-apis can check a caller's key only by asking this server.
        throw new Error(
            'API_KEY_INTROSPECTION_ACCOUNTS and API_KEY_INTROSPECTION_AUDIENCE must be set while ' +
                'API keys are on, because dfo-apis checks each key through this server.',
        );
    }

    const { checkVisitorKey } = await import('./lib/proxy/visitor');
    checkVisitorKey(process.env.NODE_ENV === 'production');

    const { visitorTokensProblem } = await import('./lib/tokens/sign');
    const tokensProblem = visitorTokensProblem();

    if (tokensProblem) {
        // Without a signing key no visitor or guest can create or manage a page in dfo-apis.
        if (process.env.NODE_ENV === 'production') {
            throw new Error(tokensProblem);
        }

        console.warn(tokensProblem);
    }

    const { resolveRuntimeConnection, connectCloudSqlRuntime, setCloudSqlRuntimeStream } =
        await import('../db/connection');

    let connection;

    try {
        connection = resolveRuntimeConnection();
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error);

        // Throwing in dev would kill `next dev`'s server on every reload.
        if (process.env.NODE_ENV === 'production') {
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

    // This record has the database refuse to delete an account whose components dfo-apis still has,
    // so it must be committed before this server can sign a visitor token. Next keeps a rejection:
    // the process stays up, answers every request with 500 and fails the startup probe.
    const { recordComponentAccountsServed } = await import('./lib/auth/componentAccounts');
    const { db } = await import('./lib/db');

    try {
        await recordComponentAccountsServed(db);
    } catch (error) {
        if (process.env.NODE_ENV === 'production') {
            throw error;
        }

        console.warn('[db] the component accounts record could not be written', String(error));
    }
}

export const onRequestError = Sentry.captureRequestError;
