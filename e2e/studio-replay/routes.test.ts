/**
 * The addresses the browser and shared links use, asked of the production
 * build over a stub dfo-apis: which handler answers each once next.config's
 * rewrites and src/proxy.ts have run, and what a share read sends back. The
 * conversations in studioReplay.test.ts answer `/api/studio/*` themselves, so
 * they cannot show a path that reaches the wrong handler. With
 * STUDIO_REPLAY_SHARD set, the first shard runs it.
 */
import assert from 'node:assert/strict';
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { createServer, request, type IncomingHttpHeaders } from 'node:http';
import type { AddressInfo } from 'node:net';
import test, { after, before } from 'node:test';

import { componentRead, DATASET_FRAME } from '../../src/lib/studio/test/fixtures/component-read.ts';

import { startSite } from './site.ts';

const V1_CARD = 'cmp_00000000000000000000000001';
const V2_CARD = 'comp_00000000000000000000000001';
// The site caches a share's cards by id across runs of one build.
const SHARE = randomBytes(4).toString('hex');
const HOST = 'site.test';
const ORIGIN = `https://${HOST}`;
const FIRST_SHARD = /^(?:1\/\d+)?$/.test(process.env.STUDIO_REPLAY_SHARD ?? '');

const card = { component_id: V1_CARD, revision: 3, frame: DATASET_FRAME };

const seen: string[] = [];
const apis = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://apis.test');
    const json = (body: unknown, headers: Record<string, string> = {}) =>
        res
            .writeHead(200, { 'content-type': 'application/json', ...headers })
            .end(JSON.stringify(body));

    seen.push(`${req.method} ${url.pathname}${url.search}`);

    switch (url.pathname) {
        case `/api/presentation/components/${V1_CARD}`:
            return json({ component_id: V1_CARD, revision: 3 }, { 'cache-control': 'no-cache' });
        case `/v2/components/${V2_CARD}`:
            return json({ id: V2_CARD, revision: 3 });
        case `/api/presentation/components/${V1_CARD}/revisions/3/data`:
        case `/api/presentation/shares/${SHARE}/slots/1/data`:
            return res
                .writeHead(200, {
                    'content-type': 'text/csv',
                    'content-disposition': 'attachment; filename="card.csv"',
                })
                .end('year,value\n2020,1\n');
        case `/api/presentation/shares/${SHARE}`:
            return json({
                id: SHARE,
                title: 'A share',
                kind: 'canvas',
                mode: 'snapshot',
                revision: 1,
                created_at: '2026-12-17T00:00:00Z',
                payload: {
                    widgets: [{ id: 'w1', kind: 'chart', turn: 1, chartType: 'line', slot: 0 }],
                    messages: [],
                },
                slots: [{ slot: 1, card }],
            });
        case `/api/presentation/shares/${SHARE}/slots/1`:
            return json(
                {
                    ...componentRead(V1_CARD, 3, DATASET_FRAME),
                    frame: DATASET_FRAME,
                    freshness: 'current',
                    retention: null,
                },
                { 'cache-control': 'public, max-age=300', etag: '"slot"' },
            );
        default:
            res.writeHead(404, { 'content-type': 'application/problem+json' }).end(
                JSON.stringify({ code: 'not_found', status: 404 }),
            );
    }
});

type Answer = { status: number; headers: IncomingHttpHeaders; body: string };

// fetch cannot name a Host of its own.
const ask = (
    site: string,
    path: string,
    { method = 'GET', headers = {}, body = '' } = {},
): Promise<Answer> =>
    new Promise((resolve, reject) => {
        seen.length = 0;

        const req = request(
            new URL(path, site),
            {
                method,
                headers: { host: HOST, 'x-forwarded-proto': 'https', ...headers },
            },
            (res) => {
                let text = '';

                res.setEncoding('utf8');
                res.on('data', (chunk) => (text += chunk));
                res.on('end', () =>
                    resolve({ status: res.statusCode ?? 0, headers: res.headers, body: text }),
                );
            },
        );

        req.on('error', reject);
        req.end(body);
    });

const codeOf = ({ body }: Answer): unknown => JSON.parse(body).code;

const routes = { skip: !FIRST_SHARD && 'the first shard runs it' };

let off: Awaited<ReturnType<typeof startSite>>;
let on: Awaited<ReturnType<typeof startSite>>;

before(async () => {
    if (!FIRST_SHARD) return;

    apis.listen(0, '127.0.0.1');
    await once(apis, 'listening');

    const base = {
        SEARCH_API_BASE: `http://127.0.0.1:${(apis.address() as AddressInfo).port}`,
        CALLER_HMAC_KEY: 'routes-test-key',
        VISITOR_LIMITS_ENABLED: 'true',
    };
    const signing = generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey;

    off = await startSite(undefined, base);
    on = await startSite(undefined, {
        ...base,
        V2_VERSIONS_ENABLED: 'true',
        V2_COMPONENTS_ENABLED: 'true',
        V2_VISITOR_TOKENS_ENABLED: 'true',
        DFO_TOKEN_ISSUER: ORIGIN,
        DFO_TOKEN_SIGNING_KEY: JSON.stringify({
            ...signing.export({ format: 'jwk' }),
            kid: 'routes-test',
        }),
    });
});

after(async () => {
    await Promise.all([off?.stop(), on?.stop()]);
    apis.closeAllConnections();
    apis.close();
});

test(
    'with the component switches off, a saved card and its file come from the v1 API',
    routes,
    async () => {
        for (const [studio, proxied, upstream] of [
            [
                `/api/studio/components/${V1_CARD}?revision=3`,
                `/api/presentation/components/${V1_CARD}?revision=3`,
                `GET /api/presentation/components/${V1_CARD}?revision=3`,
            ],
            [
                `/api/studio/components/${V1_CARD}/revisions/3/data?format=csv&bundle=false`,
                `/api/presentation/components/${V1_CARD}/revisions/3/data?format=csv&bundle=false`,
                `GET /api/presentation/components/${V1_CARD}/revisions/3/data?format=csv&bundle=false`,
            ],
        ] as const) {
            const expected = await ask(off.url, proxied);
            const answer = await ask(off.url, studio);

            assert.deepEqual(seen, [upstream]);
            assert.equal(answer.status, 200, studio);
            assert.equal(answer.body, expected.body);

            for (const name of [
                'content-type',
                'content-disposition',
                'cache-control',
                'set-cookie',
            ]) {
                assert.deepEqual(answer.headers[name], expected.headers[name], `${studio} ${name}`);
            }
        }

        assert.equal(
            (await ask(off.url, `/api/studio/components/${V2_CARD}?revision=3`)).status,
            404,
        );
        assert.deepEqual(seen, []);
    },
);

test(
    'with the component switches on, a v2 card and its file come from the v2 API',
    routes,
    async () => {
        const read = await ask(on.url, `/api/studio/components/${V2_CARD}?revision=3`);

        assert.equal(read.status, 200);
        assert.deepEqual(seen, [`GET /v2/components/${V2_CARD}?view=presentation&revision=3`]);
        assert.equal(read.headers['cache-control'], 'private, no-store');

        const rows = await ask(
            on.url,
            `/api/studio/components/${V2_CARD}/revisions/3/data?format=csv&bundle=false`,
        );

        assert.equal(rows.status, 200);
        assert.equal(seen.length, 1);
        assert.match(seen[0]!, new RegExp(`^GET /v2/components/${V2_CARD}\\?`));

        const bundle = await ask(
            on.url,
            `/api/studio/components/${V2_CARD}/revisions/3/data?format=csv&bundle=true`,
        );

        assert.equal(bundle.status, 307);
        assert.match(bundle.headers.location ?? '', new RegExp(`^/s/${V2_CARD}/download\\?`));
    },
);

test('every other Studio path keeps the harness proxy', routes, async () => {
    const turn = await ask(off.url, '/api/studio/turn', { method: 'OPTIONS' });

    // The proxy names the methods a harness route takes, and reads nothing.
    assert.equal(turn.status, 204);
    assert.match(turn.headers.allow ?? '', /POST/);
    assert.equal((await ask(off.url, '/api/studio/unknown')).status, 404);
});

test('a share read outside the pages keeps its caching and gets no cookie', routes, async () => {
    for (const site of [off, on]) {
        // What each answers, as it does with no proxy in front of it.
        for (const [path, cacheControl] of [
            [`/embed/${SHARE}`, 'private, no-cache, no-store, max-age=0, must-revalidate'],
            [`/s/${SHARE}/data.csv?slot=1`, 'no-store'],
            [`/api/share/${SHARE}/embed-fallback`, 'no-store'],
            [`/api/share/${SHARE}/cards/w1/data?slot=1`, 'no-store'],
            [`/api/share/${SHARE}/cards/w1/refresh?slot=1`, 'public, max-age=300'],
        ] as const) {
            const answer = await ask(site.url, path);

            assert.equal(answer.status, 200, path);
            assert.equal(answer.headers['set-cookie'], undefined, path);
            assert.equal(answer.headers['cache-control'], cacheControl, path);
        }

        // A page on the same server is issued one, so the absence above
        // is not a switch left off.
        assert.match(String((await ask(site.url, '/studio')).headers['set-cookie']), /dfo_v=/);
    }
});

test('guest registration takes the public host and refuses another site', routes, async () => {
    const register = (site: string, origin: string) =>
        ask(site, '/api/guest', {
            method: 'POST',
            headers: { origin, 'content-type': 'application/json' },
            body: '{}',
        });

    assert.equal((await register(off.url, ORIGIN)).status, 404);
    assert.equal(codeOf(await register(on.url, ORIGIN)), 'request_invalid');
    assert.equal(codeOf(await register(on.url, 'https://other.test')), 'cross_origin');
});
