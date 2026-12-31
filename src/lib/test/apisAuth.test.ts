/**
 * `apisAuth.ts`: on Cloud Run a request to the apis origin carries a
 * metadata-minted ID token for that origin, held until shortly before it
 * expires and minted once for concurrent callers. Every other request goes
 * out as given, and a failed mint fails the request.
 */
import assert from 'node:assert/strict';
import { globSync, readFileSync } from 'node:fs';
import test from 'node:test';

import {
    APIS_AUTH_HEADER,
    createApisFetch,
    REFRESH_EARLY_MS,
    SERVICE_TOKEN_HEADER,
} from '../apisAuth.ts';
import { METADATA_IDENTITY_URL } from '../googleIdToken.ts';
import { CACHE, problemReply } from './contractBodies.ts';
import { contractExempt } from './contractReplies.ts';
import { idToken } from './siteProof.ts';

const APIS = 'https://apis.example.org';
const STUDIO = 'https://ai.example.org';
const missing = () => problemReply(404, 'not_found');
const ON_CLOUD_RUN = { K_SERVICE: 'dfo-dev-website-staging', SEARCH_API_BASE: `${APIS}/` };
const T0 = 1_800_000_000_000;
const HOUR_MS = 3_600_000;

// Answers the metadata server with tokens n1, n2, ... (each valid for an
// hour from the clock) and every other URL with `respond`, or 200 when it
// is absent, recording both.
const stubbed = ({
    env = ON_CLOUD_RUN,
    metadata,
    respond = () => new Response('ok'),
}: {
    env?: Record<string, string>;
    metadata?: () => Promise<Response>;
    respond?: (url: string) => Response;
} = {}) => {
    const clock = { now: T0 };
    const mints: { url: string; flavor: string | null }[] = [];
    const sent: {
        url: string;
        headers: Headers;
        method: string | undefined;
        body: unknown;
        redirect: RequestRedirect | undefined;
    }[] = [];
    const logged: unknown[] = [];

    const apisFetch = createApisFetch({
        env,
        now: () => clock.now,
        log: (_message, error) => logged.push(error),
        fetchImpl: async (input, init) => {
            const url = input instanceof Request ? input.url : String(input);

            if (url.startsWith(METADATA_IDENTITY_URL)) {
                mints.push({ url, flavor: new Headers(init?.headers).get('metadata-flavor') });

                if (metadata) {
                    return metadata();
                }

                const exp = Math.floor((clock.now + HOUR_MS) / 1000);

                return new Response(idToken(exp, { n: mints.length }));
            }

            sent.push({
                url,
                headers: new Headers(
                    init?.headers ?? (input instanceof Request ? input.headers : undefined),
                ),
                method: init?.method,
                body: init?.body,
                redirect: init?.redirect,
            });

            return respond(url);
        },
    });

    return { apisFetch, clock, mints, sent, logged };
};

const claimN = (headers: Headers): unknown => {
    const token = headers.get(APIS_AUTH_HEADER)?.replace(/^Bearer /, '') ?? '';
    const payload = token.split('.')[1] ?? '';

    return JSON.parse(atob(payload.replace(/-/g, '+').replace(/_/g, '/'))).n;
};

test('off Cloud Run a request to apis goes out as given, with no mint', async () => {
    const { apisFetch, mints, sent } = stubbed({ env: { SEARCH_API_BASE: APIS } });

    await apisFetch(`${APIS}/health`, { headers: { accept: 'application/json' } });

    assert.equal(mints.length, 0);
    assert.equal(sent[0]!.headers.get(APIS_AUTH_HEADER), null);
    assert.equal(sent[0]!.headers.get('accept'), 'application/json');
});

for (const [label, env] of [
    ['a service', ON_CLOUD_RUN],
    [
        'a Job',
        { CLOUD_RUN_JOB: 'dfo-dev-website-staging-library-share-check', SEARCH_API_BASE: APIS },
    ],
] as const) {
    test(`on Cloud Run ${label}'s request to apis carries a token minted for the apis origin`, async () => {
        const { apisFetch, mints, sent } = stubbed({ env });

        await apisFetch(`${APIS}/health?q=aid`, {
            headers: { authorization: 'Bearer caller' },
        });

        assert.equal(mints.length, 1);
        assert.equal(new URL(mints[0]!.url).searchParams.get('audience'), APIS);
        assert.equal(new URL(mints[0]!.url).searchParams.get('format'), 'full');
        assert.equal(mints[0]!.flavor, 'Google');
        assert.equal(claimN(sent[0]!.headers), 1);
        assert.equal(sent[0]!.headers.get('authorization'), 'Bearer caller');
        assert.equal(sent[0]!.headers.get(SERVICE_TOKEN_HEADER), null);
    });
}

test('a Request to apis keeps its own headers beside the token', async () => {
    const { apisFetch, sent } = stubbed();

    await apisFetch(new Request(`${APIS}/health`, { headers: { accept: 'text/csv' } }));

    assert.equal(sent[0]!.headers.get('accept'), 'text/csv');
    assert.equal(claimN(sent[0]!.headers), 1);
});

for (const [label, url] of [
    ['another origin (dfo-ai)', `${STUDIO}/studio/refresh`],
    ['the apis host on another port', 'https://apis.example.org:8443/health'],
    ['a relative path', '/health'],
]) {
    test(`on Cloud Run a request to ${label} goes out as given`, async () => {
        const { apisFetch, mints, sent } = stubbed();

        await apisFetch(url!, { headers: { authorization: 'Bearer studio' } });

        assert.equal(mints.length, 0);
        assert.equal(sent[0]!.headers.get(APIS_AUTH_HEADER), null);
        assert.equal(sent[0]!.headers.get('authorization'), 'Bearer studio');
    });
}

const redirectTo = (location: string, status = 302) =>
    new Response(null, { status, headers: { location } });

test('a redirect off the apis origin is followed without the token or authorization', async () => {
    const OUTSIDE = 'https://storage.example.net';
    const { apisFetch, sent } = stubbed({
        respond: (url) =>
            url === `${APIS}/artifact`
                ? redirectTo(`${OUTSIDE}/signed?sig=1`)
                : url.startsWith(OUTSIDE)
                  ? redirectTo(`${APIS}/back`)
                  : new Response('file'),
    });

    const res = await apisFetch(`${APIS}/artifact`, {
        headers: { authorization: 'Bearer caller' },
    });

    assert.equal(await res.text(), 'file');
    assert.deepEqual(
        sent.map(({ url }) => url),
        [`${APIS}/artifact`, `${OUTSIDE}/signed?sig=1`, `${APIS}/back`],
    );
    assert.equal(claimN(sent[0]!.headers), 1);
    assert.equal(sent[0]!.headers.get('authorization'), 'Bearer caller');

    // The hop back to apis stays bare, since the token is gone for every later hop.
    for (const { headers } of sent.slice(1)) {
        assert.equal(headers.get(APIS_AUTH_HEADER), null);
        assert.equal(headers.get('authorization'), null);
    }
});

test('direct workload calls send service identity alone and refuse redirects', async () => {
    const { apisFetch, mints, sent } = stubbed();

    await apisFetch(
        `${APIS}/internal/components/delete-account`,
        { method: 'POST', headers: { 'x-dfo-principal': 'caller-supplied' } },
        'service',
    );

    assert.equal(mints.length, 1);
    assert.equal(sent[0]!.redirect, 'error');
    assert.equal(sent[0]!.headers.get('x-dfo-principal'), null);
    assert.equal(
        sent[0]!.headers.get(SERVICE_TOKEN_HEADER),
        sent[0]!.headers.get(APIS_AUTH_HEADER)?.slice(7),
    );
    await assert.rejects(
        apisFetch(`${STUDIO}/internal/components/delete-account`, {}, 'service'),
        /apis origin/,
    );
    assert.equal(sent.length, 1);
});

const PRINCIPAL = 'x-dfo-caller-principal';

test('at the public address a call proves the service only where dfo-apis cannot take it for the site', async () => {
    const { apisFetch, sent } = stubbed({
        env: { ...ON_CLOUD_RUN, APIS_PUBLIC_ADDRESS: 'true' },
        respond: () => contractExempt(new Response(), 'only the request is read'),
    });
    const named = { [PRINCIPAL]: 'secret', 'x-dfo-caller': 'ip:1' };

    for (const [path, headers, proves] of [
        ['/v2/search/resolve', named, true],
        ['/v2', named, true],
        ['/v/cv_1', named, true],
        // dfo-apis refuses a principal with no caller.
        ['/v2', { [PRINCIPAL]: 'secret' }, true],
        ['/v2/components', { authorization: 'Bearer visitor' }, true],
        ['/v2', {}, false],
        ['/v/cv_1', {}, false],
        // A caller without the principal names nobody to dfo-apis.
        ['/v2', { 'x-dfo-caller': 'ip:1' }, false],
        ['/v2', { [PRINCIPAL]: '' }, false],
        ['/openapi.json', {}, false],
        ['/codes/request_invalid', {}, true],
        ['/openapi.json', named, false],
        ['/v2x', named, false],
        ['/codesx', named, false],
    ] as [string, Record<string, string>, boolean][]) {
        await apisFetch(`${APIS}${path}`, {
            headers: { ...headers, [SERVICE_TOKEN_HEADER]: 'visitor' },
        });

        const { headers: carried } = sent.at(-1)!;

        assert.equal(
            carried.get(SERVICE_TOKEN_HEADER),
            proves ? carried.get(APIS_AUTH_HEADER)?.slice(7) : null,
            `${path} ${JSON.stringify(headers)}`,
        );
    }
});

test('a redirect keeps the service token on public paths, and the caller on the apis origin', async () => {
    const hops: Record<string, string> = {
        '/v/cv_1': '/v2/datasets/spec_1',
        '/v2/datasets/spec_1': '/health',
        '/health': `${STUDIO}/elsewhere`,
        '/codes/not_found': '/v2',
    };
    const { apisFetch, sent } = stubbed({
        env: { ...ON_CLOUD_RUN, APIS_PUBLIC_ADDRESS: 'true' },
        respond: (url) => {
            const next = hops[new URL(url).pathname];

            return contractExempt(
                next ? redirectTo(next) : new Response(),
                'only the request is read',
            );
        },
    });
    const carried = () =>
        sent
            .splice(0)
            .map(({ headers }) => [
                headers.has(SERVICE_TOKEN_HEADER),
                headers.has(PRINCIPAL),
                headers.has('x-dfo-caller'),
            ]);

    await apisFetch(`${APIS}/v/cv_1`, {
        headers: { [PRINCIPAL]: 'secret', 'x-dfo-caller': 'ip:1' },
    });
    assert.deepEqual(carried(), [
        [true, true, true],
        [true, true, true],
        [false, true, true],
        [false, false, false],
    ]);

    // The token of a path that needs no caller does not reach /v2 unnamed.
    await apisFetch(`${APIS}/codes/not_found`);
    assert.deepEqual(carried(), [
        [true, false, false],
        [false, false, false],
    ]);
});

test("the site's own work proves the service on /v2 unnamed, and else goes out as any call", async () => {
    const hops: Record<string, string> = {
        '/v/cv_1': '/v2/datasets/spec_1',
        '/v2/datasets/spec_1': '/health',
        '/health': `${STUDIO}/elsewhere`,
    };
    const respond = (url: string) => {
        const next = hops[new URL(url).pathname];

        return contractExempt(next ? redirectTo(next) : new Response(), 'only the request is read');
    };
    const proofs = async (env: Record<string, string>) => {
        const { apisFetch, mints, sent } = stubbed({ env, respond });

        await apisFetch(`${APIS}/v/cv_1`, undefined, 'siteWork');

        return { minted: mints.length, sent: sent.map((s) => s.headers.has(SERVICE_TOKEN_HEADER)) };
    };

    assert.deepEqual(await proofs({ ...ON_CLOUD_RUN, APIS_PUBLIC_ADDRESS: 'true' }), {
        minted: 1,
        sent: [true, true, false, false],
    });
    // The address changes nothing for the site's own work.
    assert.deepEqual(await proofs(ON_CLOUD_RUN), { minted: 1, sent: [true, true, false, false] });
    // Off Cloud Run fetch itself follows redirects.
    assert.deepEqual(await proofs({ SEARCH_API_BASE: APIS, APIS_PUBLIC_ADDRESS: 'true' }), {
        minted: 0,
        sent: [false],
    });
});

test("only the site's own Jobs and shared reads declare their calls the site's work", () => {
    const root = new URL('../../../', import.meta.url);
    const files = globSync('{src,db,scripts}/**/*.{ts,tsx}', {
        cwd: root,
        exclude: (name) => name === 'test',
    });

    assert.deepEqual(
        files
            .filter((file) => readFileSync(new URL(file, root), 'utf8').includes('apisSiteFetch'))
            .toSorted(),
        [
            'db/backfill-card-cites.ts',
            'db/check-library-shares.ts',
            'src/lib/apisAuth.ts',
            'src/lib/docs/reference/served.ts',
            'src/lib/sources/graph.ts',
        ],
    );
});

test('the token names APIS_ID_TOKEN_AUDIENCE and goes to the SEARCH_API_BASE origin alone', async () => {
    const audience = 'https://apis-run.example.org';
    const { apisFetch, mints, sent } = stubbed({
        env: { ...ON_CLOUD_RUN, APIS_PUBLIC_ADDRESS: 'true', APIS_ID_TOKEN_AUDIENCE: audience },
        respond: () => contractExempt(new Response(), 'only the request is read'),
    });

    const named = { headers: { [PRINCIPAL]: 'secret' } };

    await apisFetch(`${APIS}/v2`, named);
    await apisFetch(`${audience}/v2`, named);

    assert.deepEqual(
        mints.map(({ url }) => new URL(url).searchParams.get('audience')),
        [audience],
    );
    assert.deepEqual(
        sent.map(({ headers }) => [
            headers.has(APIS_AUTH_HEADER),
            headers.has(SERVICE_TOKEN_HEADER),
        ]),
        [
            [true, true],
            [false, false],
        ],
    );
});

test('the Access service token goes to the apis origin alone', async () => {
    const access = { 'cf-access-client-id': 'id', 'cf-access-client-secret': 'secret' };
    const { apisFetch, sent } = stubbed({
        env: { ...ON_CLOUD_RUN, APIS_ACCESS_CLIENT_ID: 'id', APIS_ACCESS_CLIENT_SECRET: 'secret' },
        respond: (url) =>
            new URL(url).origin === new URL(APIS).origin
                ? redirectTo(`${STUDIO}/elsewhere`, 307)
                : new Response(),
    });

    await apisFetch(`${APIS}/health`);

    for (const [name, value] of Object.entries(access)) {
        assert.equal(sent[0]!.headers.get(name), value);
        assert.equal(sent[1]!.headers.get(name), null);
    }
});

const LEGACY = `${APIS}/internal/presentation/components/comp_1/legacy?revision=1`;

test('a first-party read proves the service at either address, to the apis origin alone', async () => {
    for (const env of [ON_CLOUD_RUN, { ...ON_CLOUD_RUN, APIS_PUBLIC_ADDRESS: 'true' }]) {
        const { apisFetch, sent } = stubbed({ env, respond: missing });

        // The visitor the read is for is named beside the site's proof.
        await apisFetch(
            LEGACY,
            { headers: { 'x-dfo-principal': 'caller-supplied', [PRINCIPAL]: 'secret' } },
            'firstParty',
        );

        const { headers, redirect } = sent[0]!;

        assert.equal(redirect, 'manual');
        assert.equal(headers.get('x-dfo-principal'), null);
        assert.equal(headers.get(PRINCIPAL), 'secret');
        assert.equal(headers.get(SERVICE_TOKEN_HEADER), headers.get(APIS_AUTH_HEADER)?.slice(7));
        await assert.rejects(apisFetch(`${STUDIO}/internal/x`, {}, 'firstParty'), /apis origin/);
        assert.equal(sent.length, 1);
    }
});

test("a visitor's call to the private address goes without the site's proof", async () => {
    const { apisFetch, sent } = stubbed({
        respond: () => contractExempt(new Response(), 'only the request is read'),
    });

    // dfo-apis at a private address would take the token for the site's own call.
    const calls: Record<string, string>[] = [
        { [PRINCIPAL]: 'secret', 'x-dfo-caller': 'ip:1' },
        { authorization: 'Bearer visitor' },
    ];

    for (const headers of calls) {
        await apisFetch(`${APIS}/v2/search/resolve`, {
            headers: { ...headers, [SERVICE_TOKEN_HEADER]: 'visitor' },
        });
        assert.equal(sent.at(-1)!.headers.get(SERVICE_TOKEN_HEADER), null);
        assert.ok(sent.at(-1)!.headers.has(APIS_AUTH_HEADER));
    }
});

test('a redirect of a first-party read is refused, and never followed', async () => {
    const drawing = `${APIS}/internal/presentation/components/cmp_1/drawing?revision=1`;
    const redirect = (status: number) =>
        new Response(null, {
            status,
            headers: { location: `${APIS}/internal/x`, 'cache-control': CACHE.noStore },
        });

    for (const env of [ON_CLOUD_RUN, { SEARCH_API_BASE: APIS }]) {
        for (const respond of [
            () => redirect(308),
            () => contractExempt(redirect(302), 'a drawing declares no 302'),
        ]) {
            const { apisFetch, sent } = stubbed({
                env,
                respond,
            });

            await assert.rejects(apisFetch(drawing, {}, 'firstParty'), {
                code: 'redirect_refused',
            });
            assert.equal(sent.length, 1);
        }
    }
});

test('off Cloud Run a first-party read goes out with no proof', async () => {
    const { apisFetch, mints, sent } = stubbed({
        env: { SEARCH_API_BASE: APIS },
        respond: missing,
    });

    await apisFetch(LEGACY, {}, 'firstParty');

    assert.equal(mints.length, 0);
    assert.equal(sent[0]!.redirect, 'manual');
    assert.equal(sent[0]!.headers.get(SERVICE_TOKEN_HEADER), null);
});

test('only server modules call the first-party fetch', () => {
    const root = new URL('../../', import.meta.url);
    const files = globSync('**/*.{ts,tsx}', { cwd: root, exclude: (name) => name === 'test' });
    const callers = files.filter((file) =>
        readFileSync(new URL(file, root), 'utf8').includes('apisFirstPartyFetch'),
    );

    assert.ok(callers.length > 1, 'no caller found, so the scan read nothing');
    for (const file of callers) {
        const source = readFileSync(new URL(file, root), 'utf8');

        assert.doesNotMatch(source, /^\s*['"]use client['"]/m, file);
        assert.ok(!file.startsWith('components/') && !file.startsWith('hooks/'), file);
    }
});

test('a same-origin 307 keeps the token, method and body', async () => {
    const { apisFetch, mints, sent } = stubbed({
        respond: (url) => (url === `${APIS}/a` ? redirectTo('/b', 307) : new Response('done')),
    });

    const res = await apisFetch(`${APIS}/a`, { method: 'POST', body: 'payload' });

    assert.equal(await res.text(), 'done');
    assert.equal(mints.length, 1);
    assert.deepEqual(
        sent.map(({ url, method, body }) => [url, method, body]),
        [
            [`${APIS}/a`, 'POST', 'payload'],
            [`${APIS}/b`, 'POST', 'payload'],
        ],
    );
    assert.equal(claimN(sent[1]!.headers), 1);
});

test('a 303 turns a POST into a GET without a body', async () => {
    const { apisFetch, sent } = stubbed({
        respond: (url) => (url === `${APIS}/a` ? redirectTo('/b', 303) : new Response('done')),
    });

    await apisFetch(`${APIS}/a`, { method: 'POST', body: 'payload' });

    assert.equal(sent[1]!.method, 'GET');
    assert.equal(sent[1]!.body, undefined);
});

test('a redirect loop fails after five hops', async () => {
    const { apisFetch, sent } = stubbed({ respond: () => redirectTo('/again') });

    await assert.rejects(apisFetch(`${APIS}/a`), /more than 5 redirects/);

    assert.equal(sent.length, 6);
});

for (const redirect of ['manual', 'error'] as const) {
    test(`a caller's redirect: '${redirect}' is kept and the 3xx comes back unchanged`, async () => {
        const { apisFetch, sent } = stubbed({ respond: () => redirectTo(`${STUDIO}/x`) });

        const res = await apisFetch(`${APIS}/a`, { redirect });

        assert.equal(res.status, 302);
        assert.equal(sent.length, 1);
        assert.equal(sent[0]!.redirect, redirect);
        assert.equal(claimN(sent[0]!.headers), 1);
    });
}

test('a token is reused until REFRESH_EARLY_MS before expiry, then minted again', async () => {
    const { apisFetch, clock, mints, sent } = stubbed();

    await apisFetch(`${APIS}/a`);
    clock.now = T0 + HOUR_MS - REFRESH_EARLY_MS - 1;
    await apisFetch(`${APIS}/b`);
    clock.now = T0 + HOUR_MS - REFRESH_EARLY_MS;
    await apisFetch(`${APIS}/c`);

    assert.equal(mints.length, 2);
    assert.deepEqual(
        sent.map(({ headers }) => claimN(headers)),
        [1, 1, 2],
    );
});

test('concurrent requests with no token share one mint', async () => {
    const { apisFetch, mints, sent } = stubbed();

    await Promise.all([apisFetch(`${APIS}/a`), apisFetch(`${APIS}/b`), apisFetch(`${APIS}/c`)]);

    assert.equal(mints.length, 1);
    assert.deepEqual(
        sent.map(({ headers }) => claimN(headers)),
        [1, 1, 1],
    );
});

for (const [label, metadata] of [
    ['answers 500', async () => new Response('down', { status: 500 })],
    ['is unreachable', async () => Promise.reject(new TypeError('fetch failed'))],
    [
        'answers a token with no exp',
        async () => new Response(`e30.${Buffer.from('{"n":1}').toString('base64url')}.sig`),
    ],
] as const) {
    test(`a request to apis fails, logged and unsent, when the metadata server ${label}`, async () => {
        const { apisFetch, mints, sent, logged } = stubbed({ metadata });

        for (let asked = 0; asked < 2; asked++) {
            await assert.rejects(apisFetch(`${APIS}/health`), {
                message: /apis auth: no ID token/,
                retryable: true,
            });
        }

        assert.equal(sent.length, 0);
        assert.equal(logged.length, 2);
        assert.ok(logged.every((error) => error instanceof Error && error.name === 'IdTokenError'));
        // A failed mint is not held, so the next request asks again.
        assert.equal(mints.length, 2);
    });
}

test('a failed refresh falls back to the held token until it expires, then fails', async () => {
    let answers = 0;
    const { apisFetch, clock, mints, sent, logged } = stubbed({
        metadata: async () =>
            answers++ === 0
                ? new Response(idToken(Math.floor((T0 + HOUR_MS) / 1000), { n: 1 }))
                : new Response('down', { status: 500 }),
    });

    await apisFetch(`${APIS}/a`);
    clock.now = T0 + HOUR_MS - REFRESH_EARLY_MS;
    await Promise.all([apisFetch(`${APIS}/b`), apisFetch(`${APIS}/c`)]);
    clock.now = T0 + HOUR_MS - 1;
    await apisFetch(`${APIS}/d`);
    clock.now = T0 + HOUR_MS;
    await assert.rejects(apisFetch(`${APIS}/e`), /apis auth: no ID token/);

    // The two concurrent requests share one failed refresh. Each later request asks again.
    assert.equal(mints.length, 4);
    assert.deepEqual(
        sent.map(({ url, headers }) => [new URL(url).pathname, claimN(headers)]),
        [
            ['/a', 1],
            ['/b', 1],
            ['/c', 1],
            ['/d', 1],
        ],
    );
    assert.equal(logged.length, 3);
});
