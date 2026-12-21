/**
 * `fetch` that proves the site's identity to dfo-apis. The apis Cloud Run
 * service admits a caller whose Google ID token, minted for the service's
 * URL, names an identity granted `roles/run.invoker`. On Cloud Run (where
 * `K_SERVICE` is set for a service and `CLOUD_RUN_JOB` for a Job) a request whose origin is the apis origin
 * (`searchApiBase()`) gains `X-Serverless-Authorization: Bearer <token>`,
 * with a token the metadata server mints for the runtime service account and
 * that origin as its audience. Cloud Run checks that header ahead of
 * `Authorization` and strips its signature before the container sees it, so
 * a caller's own `Authorization` (the proxy's pass-through, the bearer for
 * dfo-ai) goes through untouched. A pin or frame refresh that sends the
 * legacy principal also sends the raw ID token in X-DFO-Service-Token,
 * allowing apis to compare the two identities during the grant migration.
 *
 * A first-party read of `/internal/*` (`apisFirstPartyFetch`) carries both
 * proofs those routes take: the live-refresh principal (`LIVE_REFRESH_PRINCIPAL`)
 * in `x-dfo-principal`, and on Cloud Run the raw ID token in
 * X-DFO-Service-Token. It goes only to the apis origin and is refused when it
 * can send neither proof. It follows one redirect: a component drawing's 308,
 * which an old component id answers, to a path under `/internal/presentation/`
 * of the same origin, as a new request with its own proof. Any other redirect
 * fails, on a drawing with an ApisRedirectError. Only server code calls it: a
 * browser has neither variable.
 *
 * The token never leaves the apis origin. A tokened request that follows
 * redirects (the default) is sent with `redirect: 'manual'` and followed here,
 * because undici drops `Authorization` on a cross-origin hop but keeps custom
 * headers. A hop to another origin goes without the token and without the
 * caller's `Authorization`, and so does every hop after it. A caller that sets
 * `redirect: 'manual'` or `'error'` keeps that mode.
 *
 * Every other request, and every request off Cloud Run, goes out as given.
 * Local development reaches a private apis through `gcloud run services
 * proxy`, which signs the calls itself.
 *
 * A token is held until REFRESH_EARLY_MS before it expires, and callers that
 * find it stale share one mint. A failed mint is logged. While the held token
 * has not yet expired the request goes out with it, and the next request asks
 * again. With no unexpired token the failure is thrown and the request is not
 * sent.
 *
 * No `server-only`, DOM or Node dependency, so `node --test` imports it and
 * the browser bundle that shares `datasetsFetch` can carry it (a browser has
 * neither variable, so it sends every request as given).
 */

import { apisCall, globalFetch } from './apis/call.ts';
import { mintIdToken, type Fetch } from './googleIdToken.ts';
import { searchApiBase } from './searchApi.ts';

type Env = Record<string, string | undefined>;

export type { Fetch };

export const APIS_AUTH_HEADER = 'x-serverless-authorization';
export const SERVICE_TOKEN_HEADER = 'x-dfo-service-token';

// A refresh this long before expiry leaves a token minted for an hour 55
// minutes of use and covers clock skew and a slow request.
export const REFRESH_EARLY_MS = 5 * 60_000;

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const MAX_REDIRECTS = 5;

// Dropped from a hop that leaves the apis origin, as fetch drops `Authorization`.
const LEGACY_PRINCIPAL_HEADER = 'x-dfo-principal';
const CREDENTIAL_HEADERS = [
    APIS_AUTH_HEADER,
    SERVICE_TOKEN_HEADER,
    LEGACY_PRINCIPAL_HEADER,
    'authorization',
];
const COMPONENT_DRAWING = /^\/internal\/presentation\/components\/[^/]+\/drawing$/;
const FIRST_PARTY_DRAWINGS = '/internal/presentation/';
const LEGACY_SERVICE_WRITE = /^\/api\/datasets\/(?:frames\/refresh|[^/]+\/[^/]+\/pin)$/;

type Minted = { token: string; refreshAt: number; expiresAt: number };

// What a call proves beyond the Cloud Run token: `service` the workload's own
// identity, `firstParty` that and the live-refresh principal.
type Proof = 'service' | 'firstParty';

/** A redirect of a component drawing that `apisFirstPartyFetch` does not follow. */
export class ApisRedirectError extends Error {
    override name = 'ApisRedirectError';
    readonly code = 'redirect_refused';
}

const urlOf = (input: string | URL | Request): string =>
    input instanceof Request ? input.url : String(input);

// The origin of an absolute URL, or null for a relative path, which only the
// browser sends (to the site's own proxy).
const originOf = (url: string): string | null => (URL.canParse(url) ? new URL(url).origin : null);

const isDrawingRead = (input: string | URL | Request, init: RequestInit | undefined): boolean => {
    const url = urlOf(input);
    const method = init?.method ?? (input instanceof Request ? input.method : 'GET');

    return (
        method.toUpperCase() === 'GET' &&
        URL.canParse(url) &&
        COMPONENT_DRAWING.test(new URL(url).pathname)
    );
};

/** Where the 308 of the drawing at `url` leads. Throws for any other redirect. */
const drawingTarget = (res: Response, url: string): string => {
    const location = res.headers.get('location');
    const target = location && URL.canParse(location, url) ? new URL(location, url) : null;

    if (
        res.status !== 308 ||
        target?.origin !== new URL(url).origin ||
        !target.pathname.startsWith(FIRST_PARTY_DRAWINGS)
    ) {
        throw new ApisRedirectError(`apis auth: a component drawing's ${res.status} is refused`);
    }

    return target.href;
};

/**
 * Builds the wrapper over `fetchImpl`, which also carries the metadata call.
 * `env` is read on every request; `now` and `log` exist for tests.
 */
export const createApisFetch = ({
    fetchImpl = globalFetch,
    env = globalThis.process?.env ?? {},
    now = Date.now,
    log = console.error,
}: {
    fetchImpl?: Fetch;
    env?: Env;
    now?: () => number;
    log?: (message: string, error: unknown) => void;
} = {}) => {
    const held = new Map<string, Minted>();
    const minting = new Map<string, Promise<Minted>>();

    const mint = async (audience: string): Promise<Minted> => {
        const { token, expiresAt } = await mintIdToken(audience, fetchImpl);

        return { token, refreshAt: expiresAt - REFRESH_EARLY_MS, expiresAt };
    };

    const tokenFor = async (audience: string): Promise<string> => {
        const current = held.get(audience);

        if (current && now() < current.refreshAt) {
            return current.token;
        }

        let pending = minting.get(audience);

        if (!pending) {
            pending = mint(audience)
                .then((minted) => {
                    held.set(audience, minted);

                    return minted;
                })
                .catch((error: unknown) => {
                    const fallback = held.get(audience);

                    if (fallback && now() < fallback.expiresAt) {
                        log(
                            `apis auth: refresh failed for ${audience}, using the held token`,
                            error,
                        );

                        return fallback;
                    }

                    log(`apis auth: no ID token for ${audience}`, error);

                    throw new Error(`apis auth: no ID token for ${audience}`, { cause: error });
                })
                .finally(() => minting.delete(audience));
            minting.set(audience, pending);
        }

        return (await pending).token;
    };

    // Sends the request and follows its redirects as fetch would, minus the
    // credentials on a hop that leaves the apis origin. `headers` is ours to edit.
    const sendFollowing = async (
        input: string | URL | Request,
        init: RequestInit | undefined,
        headers: Headers,
        audience: string,
    ): Promise<Response> => {
        let url = urlOf(input);
        let method = init?.method ?? (input instanceof Request ? input.method : 'GET');
        let body = init?.body;
        let res = await apisCall(fetchImpl, input, { ...init, headers, redirect: 'manual' });

        for (let hops = 0; ; hops++) {
            const location = res.headers.get('location');

            if (!REDIRECT_STATUSES.has(res.status) || location === null) {
                return res;
            }

            if (hops === MAX_REDIRECTS) {
                throw new TypeError(`apis auth: more than ${MAX_REDIRECTS} redirects`);
            }

            await res.body?.cancel();
            url = new URL(location, url).href;

            if (res.status === 303 || (method === 'POST' && [301, 302].includes(res.status))) {
                method = 'GET';
                body = undefined;
            }

            if (originOf(url) !== audience) {
                CREDENTIAL_HEADERS.forEach((name) => headers.delete(name));
            }

            res = await apisCall(fetchImpl, url, {
                ...init,
                method,
                headers,
                body,
                redirect: 'manual',
            });
        }
    };

    // One request, with the proof made for its own URL. `proofRedirect` is the redirect mode of
    // a request that carries a service or first-party proof.
    const send = async (
        input: Parameters<Fetch>[0],
        init: RequestInit | undefined,
        proof: Proof | undefined,
        proofRedirect: 'error' | 'manual' = 'error',
    ): Promise<Response> => {
        const url = urlOf(input);
        const audience =
            env.K_SERVICE || env.CLOUD_RUN_JOB ? new URL(searchApiBase(env)).origin : null;
        const headers = new Headers(
            init?.headers ?? (input instanceof Request ? input.headers : undefined),
        );
        const firstParty = proof === 'firstParty';
        const serviceWork = proof !== undefined;

        if (firstParty) {
            const principal = env.LIVE_REFRESH_PRINCIPAL?.trim();

            if (originOf(url) !== new URL(searchApiBase(env)).origin) {
                throw new Error('apis auth: a first-party proof goes only to the apis origin');
            }

            if (!principal && audience === null) {
                throw new Error('apis auth: no first-party proof, LIVE_REFRESH_PRINCIPAL is unset');
            }

            headers.delete(LEGACY_PRINCIPAL_HEADER);
            if (principal) headers.set(LEGACY_PRINCIPAL_HEADER, principal);

            if (audience === null) {
                return apisCall(fetchImpl, input, { ...init, headers, redirect: proofRedirect });
            }
        }

        if (audience === null || originOf(url) !== audience) {
            if (serviceWork) {
                throw new Error('apis auth: service identity requires the Cloud Run apis origin');
            }

            return apisCall(fetchImpl, input, init);
        }

        const token = await tokenFor(audience);
        const method = init?.method ?? (input instanceof Request ? input.method : 'GET');
        const legacyWrite =
            method.toUpperCase() === 'POST' &&
            headers.has(LEGACY_PRINCIPAL_HEADER) &&
            LEGACY_SERVICE_WRITE.test(new URL(url).pathname);

        headers.set(APIS_AUTH_HEADER, `Bearer ${token}`);
        headers.delete(SERVICE_TOKEN_HEADER);

        if (serviceWork || legacyWrite) {
            headers.set(SERVICE_TOKEN_HEADER, token);
        }

        if (serviceWork) {
            return apisCall(fetchImpl, input, { ...init, headers, redirect: proofRedirect });
        }

        const redirect = init?.redirect ?? (input instanceof Request ? input.redirect : 'follow');

        return redirect === 'follow'
            ? sendFollowing(input, init, headers, audience)
            : apisCall(fetchImpl, input, { ...init, headers });
    };

    return async (
        input: Parameters<Fetch>[0],
        init?: RequestInit,
        proof?: Proof,
    ): Promise<Response> => {
        if (proof !== 'firstParty' || !isDrawingRead(input, init)) {
            return send(input, init, proof);
        }

        const res = await send(input, init, proof, 'manual');

        if (!REDIRECT_STATUSES.has(res.status)) return res;

        await res.body?.cancel();

        const headers = init?.headers ?? (input instanceof Request ? input.headers : undefined);
        const drawn = await send(
            drawingTarget(res, urlOf(input)),
            { ...init, headers },
            proof,
            'manual',
        );

        if (REDIRECT_STATUSES.has(drawn.status)) {
            await drawn.body?.cancel();

            throw new ApisRedirectError('apis auth: a component drawing redirected twice');
        }

        return drawn;
    };
};

/** The global `fetch`, read at call time, with the apis token on Cloud Run. */
const fetchWithIdentity = createApisFetch();

export const apisFetch: Fetch = fetchWithIdentity;

/** A workload-authenticated server call to apis, with redirects refused. */
export const apisServiceFetch: Fetch = (input, init) =>
    // eslint-disable-next-line dfo/apis-call -- built above, and sends through apisCall itself
    fetchWithIdentity(input, init, 'service');

/** A server call to an apis `/internal/*` route, with the first-party proof
 *  it takes. Redirects are refused, save the one 308 of a component drawing. */
export const apisFirstPartyFetch: Fetch = (input, init) =>
    // eslint-disable-next-line dfo/apis-call -- built above, and sends through apisCall itself
    fetchWithIdentity(input, init, 'firstParty');
