/**
 * `googleImpersonation.ts` through `createApisFetch`: a laptop that may act as
 * a service account proves the site to dfo-apis as Cloud Run does.
 */
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test, { type TestContext } from 'node:test';

import { APIS_AUTH_HEADER, createApisFetch, SERVICE_TOKEN_HEADER } from '../apisAuth.ts';
import { problemReply } from './contractBodies.ts';
import { SERVICE_TOKEN } from './siteProof.ts';

const APIS = 'https://apis.example.org';
const ACCOUNT = 'site@example.org';
const READ = `${APIS}/internal/presentation/catalogue`;
const DEVELOPER = {
    type: 'authorized_user',
    client_id: 'client',
    client_secret: 'client-secret',
    refresh_token: 'refresh-token',
};

// A laptop whose gcloud keeps `credentials`, and what it sends to Google and to dfo-apis.
const laptop = async (
    t: TestContext,
    credentials: unknown,
    google: (url: string) => Response = (url) =>
        Response.json(
            url.includes('generateIdToken') ? { token: SERVICE_TOKEN } : { access_token: 'access' },
        ),
) => {
    const home = await mkdtemp(path.join(tmpdir(), 'adc-'));
    const asked: { url: string; headers: Headers; body: unknown }[] = [];
    const sent: Headers[] = [];
    const logged: unknown[] = [];

    t.after(() => rm(home, { recursive: true }));

    if (credentials !== undefined) {
        await writeFile(
            path.join(home, 'application_default_credentials.json'),
            typeof credentials === 'string' ? credentials : JSON.stringify(credentials),
        );
    }

    const apisFetch = createApisFetch({
        env: {
            SEARCH_API_BASE: APIS,
            APIS_IMPERSONATE_SERVICE_ACCOUNT: ACCOUNT,
            CLOUDSDK_CONFIG: home,
        },
        log: (_message, error) => logged.push(error),
        fetchImpl: async (input, init) => {
            const url = String(input);
            const headers = new Headers(init?.headers);

            if (new URL(url).origin === APIS) {
                sent.push(headers);

                return problemReply(404, 'not_found');
            }

            asked.push({ url, headers, body: init?.body });

            return google(url);
        },
    });

    return { apisFetch, asked, sent, logged };
};

test("a developer's own credentials mint the account's token for the apis origin, once", async (t) => {
    const { apisFetch, asked, sent } = await laptop(t, DEVELOPER);

    await apisFetch(READ, {}, 'firstParty');
    await apisFetch(READ, {}, 'firstParty');

    assert.deepEqual(
        asked.map(({ url }) => url),
        [
            'https://oauth2.googleapis.com/token',
            `https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/${encodeURIComponent(ACCOUNT)}:generateIdToken`,
        ],
    );
    assert.equal(new URLSearchParams(String(asked[0]!.body)).get('refresh_token'), 'refresh-token');
    assert.equal(asked[1]!.headers.get('authorization'), 'Bearer access');
    assert.deepEqual(JSON.parse(String(asked[1]!.body)), { audience: APIS, includeEmail: true });

    for (const headers of sent) {
        assert.equal(headers.get(SERVICE_TOKEN_HEADER), SERVICE_TOKEN);
        // The platform's own header is for a request that Cloud Run sends.
        assert.equal(headers.get(APIS_AUTH_HEADER), null);
    }
});

test('a call that takes no proof mints nothing', async (t) => {
    const { apisFetch, asked, sent } = await laptop(t, DEVELOPER);

    await apisFetch(`${APIS}/health`);
    assert.deepEqual([asked.length, sent[0]!.get(SERVICE_TOKEN_HEADER)], [0, null]);
});

test('without usable credentials the read is unsent, and no secret is logged', async (t) => {
    for (const [credentials, google] of [
        [undefined],
        ['{"refresh_token": "refresh-token" broken'],
        [{ ...DEVELOPER, type: 'service_account' }],
        [DEVELOPER, () => Response.json({ error: 'refresh-token' }, { status: 400 })],
        [DEVELOPER, () => Response.json({ access_token: 'access', token: 'not a token' })],
    ] as [unknown, ((url: string) => Response)?][]) {
        const { apisFetch, sent, logged } = await laptop(t, credentials, google);

        await assert.rejects(apisFetch(READ, {}, 'firstParty'), { retryable: true });
        assert.equal(sent.length, 0);
        assert.equal(logged.length, 1);
        assert.doesNotMatch(String((logged[0] as Error).stack), /refresh-token|client-secret/);
    }
});
