/**
 * Google ID tokens for a service account a developer may impersonate, for a
 * laptop that calls a deployed dfo-apis. The developer's application default
 * credentials (`gcloud auth application-default login`) buy an access token,
 * and the IAM Credentials API mints the ID token with it, which needs
 * `roles/iam.serviceAccountOpenIdTokenCreator` on the account.
 *
 * No Node import, so the browser bundle that carries apisAuth.ts can carry it
 * too. It runs only where APIS_IMPERSONATE_SERVICE_ACCOUNT is set.
 */

import { apisCall } from './apis/call.ts';
import { asRecord } from './asRecord.ts';
import { expiryMs, IdTokenError, type Fetch, type IdToken } from './googleIdToken.ts';

type Env = Record<string, string | undefined>;

const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const IAM_CREDENTIALS = 'https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts';
const TIMEOUT_MS = 10_000;

/** Where `gcloud auth application-default login` keeps its credentials. */
const credentialsPath = (env: Env): string =>
    env.GOOGLE_APPLICATION_CREDENTIALS?.trim() ||
    `${env.CLOUDSDK_CONFIG?.trim() || `${env.HOME ?? ''}/.config/gcloud`}/application_default_credentials.json`;

const readCredentials = async (env: Env): Promise<Record<string, unknown>> => {
    const path = credentialsPath(env);
    let credentials: Record<string, unknown> | undefined;

    try {
        const { readFile } = globalThis.process.getBuiltinModule('node:fs/promises');

        credentials = asRecord(JSON.parse(await readFile(path, 'utf8')));
    } catch {
        // The error of a parse quotes the file, which holds a secret.
        throw new IdTokenError('no application default credentials could be read');
    }

    if (credentials?.type !== 'authorized_user') {
        throw new IdTokenError("the application default credentials are not a developer's own");
    }

    return credentials;
};

/** The JSON `url` answers, or an IdTokenError naming the service and its status. */
const post = async (
    fetchImpl: Fetch,
    service: string,
    url: string,
    init: RequestInit,
): Promise<Record<string, unknown>> => {
    let res: Response;

    try {
        res = await apisCall(fetchImpl, url, {
            ...init,
            method: 'POST',
            cache: 'no-store',
            signal: AbortSignal.timeout(TIMEOUT_MS),
        });
    } catch (error) {
        throw new IdTokenError(`${service} did not answer`, { cause: error });
    }

    if (!res.ok) {
        await res.body?.cancel().catch(() => undefined);

        throw new IdTokenError(`${service} answered ${res.status}`);
    }

    return asRecord(await res.json().catch(() => null)) ?? {};
};

/** An ID token of service account `account` for `audience`, with its expiry in ms. */
export const mintImpersonatedIdToken = async (
    account: string,
    audience: string,
    { fetchImpl, env }: { fetchImpl: Fetch; env: Env },
): Promise<IdToken> => {
    const { client_id, client_secret, refresh_token } = await readCredentials(env);
    const { access_token: access } = await post(fetchImpl, 'the Google token service', TOKEN_URL, {
        body: new URLSearchParams({
            grant_type: 'refresh_token',
            client_id: String(client_id),
            client_secret: String(client_secret),
            refresh_token: String(refresh_token),
        }),
    });
    const { token } = await post(
        fetchImpl,
        'IAM Credentials',
        `${IAM_CREDENTIALS}/${encodeURIComponent(account)}:generateIdToken`,
        {
            headers: {
                authorization: `Bearer ${String(access)}`,
                'content-type': 'application/json',
            },
            body: JSON.stringify({ audience, includeEmail: true }),
        },
    );
    const expiresAt = typeof token === 'string' ? expiryMs(token) : null;

    if (typeof token !== 'string' || expiresAt === null) {
        throw new IdTokenError('IAM Credentials answered no token with an expiry');
    }

    return { token, expiresAt };
};
