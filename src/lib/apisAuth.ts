/**
 * `fetch` that proves the site's identity to dfo-apis with a Google ID token of
 * the site's service account.
 *
 * On Cloud Run (where `K_SERVICE` is set for a service and `CLOUD_RUN_JOB` for
 * a Job) the metadata server mints the token, and every request whose origin is
 * the apis origin (`searchApiBase()`) carries it in `X-Serverless-Authorization`
 * for the platform, which admits an identity granted `roles/run.invoker`. Cloud
 * Run checks that header ahead of `Authorization` and strips its signature
 * before the container sees it, so a caller's own `Authorization` goes through
 * untouched. Elsewhere, `APIS_IMPERSONATE_SERVICE_ACCOUNT` names an account to
 * mint as (googleImpersonation.ts), and the platform's header is left to
 * `gcloud run services proxy`. Without it a request goes out with no token, and
 * dfo-apis answers 401 where it needs one.
 *
 * dfo-apis reads the site's proof from the raw token in X-DFO-Service-Token, and
 * a request carries it only where `provesService` or the call's `Proof` says:
 *
 *   - `apisFirstPartyFetch` and `apisServiceFetch`, for the `/internal/*` routes.
 *     Each goes only to the apis origin and follows no redirect.
 *   - `/codes/*`, which answers no visitor's data.
 *   - A `/v2` or `/v` call declared the site's own work (`apisSiteFetch`), which
 *     names nobody.
 *   - At the public address (`APIS_PUBLIC_ADDRESS`), a `/v2` or `/v` call that
 *     names its caller with `x-dfo-caller-principal` or has an `Authorization`.
 *     Nothing in front of that address checks an ID token, and dfo-apis counts
 *     the call as that caller's.
 *
 * Any other `/v2` call goes without it: dfo-apis can take a token on a visitor's
 * call for the site's own first-party call, and the visitor would gain the
 * site's grants.
 *
 * dfo-apis takes a token minted for its Cloud Run origin only, which
 * `APIS_ID_TOKEN_AUDIENCE` names where SEARCH_API_BASE is another origin. An
 * address behind Cloudflare Access also needs the service token's two headers
 * (`APIS_ACCESS_CLIENT_ID`, `APIS_ACCESS_CLIENT_SECRET`).
 *
 * The token never leaves the apis origin. A tokened request that follows
 * redirects (the default) is sent with `redirect: 'manual'` and followed here,
 * because undici drops `Authorization` on a cross-origin hop but keeps custom
 * headers. A hop to another origin goes without the token and without the
 * caller's `Authorization` and `x-dfo-caller` headers, and so does every hop
 * after it. A hop inside the origin to a path that takes no service token goes
 * without X-DFO-Service-Token. A caller that sets
 * `redirect: 'manual'` or `'error'` keeps that mode.
 *
 * A token is held until REFRESH_EARLY_MS before it expires, and callers that
 * find it stale share one mint. A failed mint is logged. While the held token
 * has not yet expired the request goes out with it, and the next request asks
 * again. With no unexpired token the failure is thrown as `retryable` and the
 * request is not sent.
 *
 * No `server-only`, DOM or Node import, so `node --test` imports it and
 * the browser bundle that shares `datasetsFetch` can carry it (a browser has
 * none of these variables, so it sends every request as given).
 */

import { apisCall, globalFetch } from './apis/call.ts';
import { mintIdToken, type Fetch, type IdToken } from './googleIdToken.ts';
import { mintImpersonatedIdToken } from './googleImpersonation.ts';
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

// What a request names its caller with. src/lib/proxy/caller.ts sets them, and
// needs Node's crypto, so the browser bundle that carries this module cannot
// import the names from it.
const CALLER_PRINCIPAL_HEADER = 'x-dfo-caller-principal';
const CALLER_HEADERS = ['x-dfo-caller', CALLER_PRINCIPAL_HEADER];

// Dropped from a hop that leaves the apis origin, as fetch drops `Authorization`.
const LEGACY_PRINCIPAL_HEADER = 'x-dfo-principal';
const ACCESS_ID_HEADER = 'cf-access-client-id';
const ACCESS_SECRET_HEADER = 'cf-access-client-secret';
const CREDENTIAL_HEADERS = [
    APIS_AUTH_HEADER,
    SERVICE_TOKEN_HEADER,
    LEGACY_PRINCIPAL_HEADER,
    ACCESS_ID_HEADER,
    ACCESS_SECRET_HEADER,
    ...CALLER_HEADERS,
    'authorization',
];
const PUBLIC_PATH = /^\/v2?(?:\/|$)/;
// Paths that answer no visitor's data and that dfo-apis serves to a service account alone.
const SERVICE_READ_PATH = /^\/codes\//;

type Minted = { token: string; refreshAt: number; expiresAt: number };

// What a call proves to dfo-apis itself. `service` and `firstParty` carry the
// token wherever they go on the apis origin, the first refusing a redirect as
// fetch does and the second with an ApisRedirectError. `siteWork` carries it
// where `provesService` says, for a call no visitor started.
type Proof = 'service' | 'firstParty' | 'siteWork';

/** A redirect that answered a first-party read, which `apisFirstPartyFetch` refuses. */
export class ApisRedirectError extends Error {
    override name = 'ApisRedirectError';
    readonly code = 'redirect_refused';
}

const urlOf = (input: string | URL | Request): string =>
    input instanceof Request ? input.url : String(input);

// The origin of an absolute URL, or null for a relative path, which only the
// browser sends (to the site's own proxy).
const originOf = (url: string): string | null => (URL.canParse(url) ? new URL(url).origin : null);

// Whether a request to `url` on the apis origin proves the site's service
// account. A visitor's call does at the public address alone. The principal
// decides that it names one, and not `x-dfo-caller`, since dfo-apis ignores a
// caller that comes without it. `siteWork` needs no caller.
const provesService = (
    url: string,
    headers: Headers,
    { siteWork, publicAddress }: { siteWork: boolean; publicAddress: boolean },
): boolean => {
    const { pathname } = new URL(url);

    return (
        SERVICE_READ_PATH.test(pathname) ||
        (PUBLIC_PATH.test(pathname) &&
            (siteWork ||
                (publicAddress &&
                    Boolean(headers.get(CALLER_PRINCIPAL_HEADER) || headers.get('authorization')))))
    );
};

/**
 * Builds the wrapper over `fetchImpl`, which also carries the calls that mint a token.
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

    const onCloudRun = (): boolean => Boolean(env.K_SERVICE || env.CLOUD_RUN_JOB);
    const impersonated = (): string | undefined =>
        env.APIS_IMPERSONATE_SERVICE_ACCOUNT?.trim() || undefined;

    const mint = async (audience: string): Promise<Minted> => {
        const account = onCloudRun() ? undefined : impersonated();
        const { token, expiresAt }: IdToken = account
            ? await mintImpersonatedIdToken(account, audience, { fetchImpl, env })
            : await mintIdToken(audience, fetchImpl);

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

                    throw Object.assign(
                        new Error(`apis auth: no ID token for ${audience}`, { cause: error }),
                        { retryable: true },
                    );
                })
                .finally(() => minting.delete(audience));
            minting.set(audience, pending);
        }

        return (await pending).token;
    };

    // Sends the request and follows its redirects as fetch would, minus the
    // credentials on a hop that leaves the apis origin, and minus the service
    // token on one `keepsProof` refuses. `headers` is ours to edit.
    const sendFollowing = async (
        input: string | URL | Request,
        init: RequestInit | undefined,
        headers: Headers,
        apisOrigin: string,
        keepsProof: (url: string, headers: Headers) => boolean,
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

            if (originOf(url) !== apisOrigin) {
                CREDENTIAL_HEADERS.forEach((name) => headers.delete(name));
            } else if (!keepsProof(url, headers)) {
                headers.delete(SERVICE_TOKEN_HEADER);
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

    // A first-party read's reply, a redirect refused.
    const sendFirstParty = async (...args: Parameters<Fetch>): Promise<Response> => {
        const res = await apisCall(fetchImpl, ...args);

        if (!REDIRECT_STATUSES.has(res.status)) return res;

        await res.body?.cancel();

        throw new ApisRedirectError(`apis auth: a first-party read's ${res.status} is refused`);
    };

    return async (
        input: Parameters<Fetch>[0],
        init?: RequestInit,
        proof?: Proof,
    ): Promise<Response> => {
        const url = urlOf(input);
        const cloudRun = onCloudRun();
        const firstParty = proof === 'firstParty';
        const serviceWork = proof === 'service' || firstParty;
        const siteWork = proof === 'siteWork';
        // A browser has no SEARCH_API_BASE to read, and no identity.
        const apisOrigin =
            cloudRun || serviceWork || impersonated() ? new URL(searchApiBase(env)).origin : null;

        if (serviceWork && originOf(url) !== apisOrigin) {
            throw new Error('apis auth: a service token goes only to the apis origin');
        }

        if (apisOrigin === null || originOf(url) !== apisOrigin) {
            return apisCall(fetchImpl, input, init);
        }

        const headers = new Headers(
            init?.headers ?? (input instanceof Request ? input.headers : undefined),
        );
        const proves = (hop: string, carried: Headers): boolean =>
            serviceWork ||
            provesService(hop, carried, {
                siteWork,
                publicAddress: env.APIS_PUBLIC_ADDRESS === 'true',
            });
        const identified = cloudRun || impersonated() !== undefined;
        const own = [SERVICE_TOKEN_HEADER, ACCESS_ID_HEADER, ACCESS_SECRET_HEADER];

        [...own, ...(serviceWork ? [LEGACY_PRINCIPAL_HEADER] : [])].forEach((name) =>
            headers.delete(name),
        );

        if (cloudRun || (identified && proves(url, headers))) {
            const token = await tokenFor(env.APIS_ID_TOKEN_AUDIENCE?.trim() || apisOrigin);

            if (cloudRun) headers.set(APIS_AUTH_HEADER, `Bearer ${token}`);
            if (proves(url, headers)) headers.set(SERVICE_TOKEN_HEADER, token);
        }

        if (identified && env.APIS_ACCESS_CLIENT_ID && env.APIS_ACCESS_CLIENT_SECRET) {
            headers.set(ACCESS_ID_HEADER, env.APIS_ACCESS_CLIENT_ID);
            headers.set(ACCESS_SECRET_HEADER, env.APIS_ACCESS_CLIENT_SECRET);
        }

        if (firstParty) {
            return sendFirstParty(input, { ...init, headers, redirect: 'manual' });
        }

        if (serviceWork) {
            return apisCall(fetchImpl, input, { ...init, headers, redirect: 'error' });
        }

        const redirect = init?.redirect ?? (input instanceof Request ? input.redirect : 'follow');

        return redirect === 'follow'
            ? sendFollowing(input, init, headers, apisOrigin, proves)
            : apisCall(fetchImpl, input, { ...init, headers });
    };
};

/** The global `fetch`, read at call time, with the site's token for apis. */
const fetchWithIdentity = createApisFetch();

export const apisFetch: Fetch = fetchWithIdentity;

/** `apisFetch` for the site's own work: a Job's reads, and a read whose answer
 *  the server keeps for every visitor. Never for a call made in a visitor's
 *  name: dfo-apis takes a `/v2` call that names nobody and carries the token for
 *  the site's own, outside any visitor's allowance. */
export const apisSiteFetch: Fetch = (input, init) =>
    // eslint-disable-next-line dfo/apis-call -- built above, and sends through apisCall itself
    fetchWithIdentity(input, init, 'siteWork');

/** A workload-authenticated server call to apis, with redirects refused. */
export const apisServiceFetch: Fetch = (input, init) =>
    // eslint-disable-next-line dfo/apis-call -- built above, and sends through apisCall itself
    fetchWithIdentity(input, init, 'service');

/** A server call to the apis origin with the service token its `/internal/*`
 *  routes take. The origin is checked and the path is the caller's to choose. A
 *  redirect is refused with an ApisRedirectError. */
export const apisFirstPartyFetch: Fetch = (input, init) =>
    // eslint-disable-next-line dfo/apis-call -- built above, and sends through apisCall itself
    fetchWithIdentity(input, init, 'firstParty');
