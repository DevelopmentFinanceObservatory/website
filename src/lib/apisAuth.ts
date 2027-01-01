/**
 * `fetch` that proves the site's identity to dfo-apis with a Google ID token of the site's service
 * account.
 *
 * On Cloud Run the token goes in `X-Serverless-Authorization`, so a caller's `Authorization` goes
 * through untouched. Elsewhere, `APIS_IMPERSONATE_SERVICE_ACCOUNT` names an account to mint as.
 * dfo-apis takes a token minted for its Cloud Run origin only, which `APIS_ID_TOKEN_AUDIENCE` names
 * where SEARCH_API_BASE is another origin. An address behind Cloudflare Access also needs
 * `APIS_ACCESS_CLIENT_ID` and `APIS_ACCESS_CLIENT_SECRET`.
 *
 * dfo-apis reads the site's proof from the raw token in X-DFO-Service-Token. It goes on
 * `/internal/*` and `/codes/*` calls, on calls declared the site's work (`apisSiteFetch`), and, at
 * the public address (`APIS_PUBLIC_ADDRESS`), where nothing else checks an ID token, on a `/v2` or
 * `/v` call that names its caller or has an `Authorization`. No other `/v2` call may have it, since
 * dfo-apis could take a visitor's call for the site's, and the visitor would gain the site's
 * grants.
 *
 * The token never leaves the apis origin: redirects are followed here, because undici drops
 * `Authorization` on a cross-origin hop but keeps custom headers. No `server-only`, DOM or Node
 * import, because the browser bundle that shares `datasetsFetch` imports it.
 */

import { apisCall, globalFetch } from './apis/call.ts';
import { mintIdToken, type Fetch, type IdToken } from './googleIdToken.ts';
import { mintImpersonatedIdToken } from './googleImpersonation.ts';
import { searchApiBase } from './searchApi.ts';

type Env = Record<string, string | undefined>;

export type { Fetch };

export const APIS_AUTH_HEADER = 'x-serverless-authorization';
export const SERVICE_TOKEN_HEADER = 'x-dfo-service-token';

// Covers clock skew and a slow request.
export const REFRESH_EARLY_MS = 5 * 60_000;

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const MAX_REDIRECTS = 5;

// src/lib/proxy/caller.ts sets these but needs Node's crypto, so the browser bundle cannot import
// the names from it.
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

// `service` refuses a redirect as fetch does, and `firstParty` with an ApisRedirectError.
// `siteWork` is a call no visitor started.
type Proof = 'service' | 'firstParty' | 'siteWork';

export class ApisRedirectError extends Error {
    override name = 'ApisRedirectError';
    readonly code = 'redirect_refused';
}

const urlOf = (input: string | URL | Request): string =>
    input instanceof Request ? input.url : String(input);

const originOf = (url: string): string | null => (URL.canParse(url) ? new URL(url).origin : null);

// The principal decides that a call names a caller, since dfo-apis ignores an `x-dfo-caller` that
// comes without it.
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

const fetchWithIdentity = createApisFetch();

export const apisFetch: Fetch = fetchWithIdentity;

/** For a Job's reads, and a read whose answer the server keeps for every visitor. Never for a
 *  call made in a visitor's name, since dfo-apis would count it outside any visitor's allowance. */
export const apisSiteFetch: Fetch = (input, init) =>
    // eslint-disable-next-line dfo/apis-call -- built above, and sends through apisCall itself
    fetchWithIdentity(input, init, 'siteWork');

export const apisServiceFetch: Fetch = (input, init) =>
    // eslint-disable-next-line dfo/apis-call -- built above, and sends through apisCall itself
    fetchWithIdentity(input, init, 'service');

/** Only the origin is checked, and the path is the caller's to choose. */
export const apisFirstPartyFetch: Fetch = (input, init) =>
    // eslint-disable-next-line dfo/apis-call -- built above, and sends through apisCall itself
    fetchWithIdentity(input, init, 'firstParty');
