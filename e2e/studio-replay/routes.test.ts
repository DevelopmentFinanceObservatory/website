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

import { makeReader, type Reader } from './account.ts';
import { startSite } from './site.ts';
import {
    CACHE,
    COMPONENT_BASE,
    datasetRef,
    problemBody,
} from '../../src/lib/test/contractBodies.ts';
import { checkedServer, contractExempt } from '../../src/lib/test/contractReplies.ts';
import { lineDrawing } from '../../src/lib/test/lineDrawing.ts';

const V1_CARD = 'cmp_00000000000000000000000001';
const V2_CARD = 'comp_00000000000000000000000001';
// The site caches a share's cards by id across runs of one build.
const SHARE = randomBytes(4).toString('hex');
const WITHDRAWN = randomBytes(4).toString('hex');
// A legacy share whose component page shows the same drawing.
const MOVED = randomBytes(4).toString('hex');
const MOVED_PAGE = 'comp_00000000000000000000000002';
// A legacy share whose component page shows a card with no drawing.
const KEPT = randomBytes(4).toString('hex');
const KEPT_PAGE = 'comp_00000000000000000000000005';
// A component page its owner edits while its links are out.
const PAGE = 'comp_00000000000000000000000003';
const HOST = 'site.test';
const ORIGIN = `https://${HOST}`;
const SITEVERIFY = new URL('https://challenges.cloudflare.com/turnstile/v0/siteverify');
const TURNSTILE_KEY = 'routes-test-turnstile';
const FIRST_SHARD = /^(?:1\/\d+)?$/.test(process.env.STUDIO_REPLAY_SHARD ?? '');

const card = { component_id: V1_CARD, revision: 3, frame: DATASET_FRAME };

// The first-party drawing omits the public card's composition, storage,
// and selection metadata.
const savedDrawing = () => {
    const drawing = componentRead(V1_CARD, 3, DATASET_FRAME);
    delete drawing.composition_id;
    delete drawing.composition_revision;
    delete drawing.retention;
    delete drawing.stored_intent.select;
    delete drawing.resolved_payload.schema_version;
    delete drawing.resolved_payload.catalog_version;
    const { inputs, sources, freshness, warnings } = drawing.resolved_payload.provenance;
    drawing.resolved_payload.provenance = { inputs, sources, freshness, warnings };
    return drawing;
};

const SLOT_SPEC = `spec_${'a'.repeat(32)}`;
const SLOT_CV = `cv_${'a'.repeat(32)}`;
/** A page slot showing `value`, live or saved by a freeze. */
const slotItem = (id: string, value: number, live: boolean) => ({
    ...COMPONENT_BASE,
    id,
    kind: 'table',
    source: { dataset: datasetRef(SLOT_SPEC), ...(live ? {} : { version: SLOT_CV }) },
    drawn_on: { version: SLOT_CV, ...(live ? { since: COMPONENT_BASE.created_at } : {}) },
    payload: { rows: [{ stat_var: 'sv', stat_var_label: 'Aid', time_period: '2020', value }] },
});
// The card MOVED_PAGE shows. Its intent gives it a drawing.
const movedItem = {
    ...slotItem(V2_CARD, 1, false),
    kind: 'line',
    select: { intent: {} },
    payload: {
        ...slotItem(V2_CARD, 1, false).payload,
        chart: lineDrawing(V2_CARD, { revision: 1, version: SLOT_CV }),
    },
};
// What PAGE shows, or null once its owner withdrew it.
let pageItems: object[] | null = [];
let pageLive = false;
const createKeys: (string | undefined)[] = [];
const guestTokens: (string | null)[] = [];

const seen: string[] = [];
// The first-party proof each /internal/* read carried.
const proofs: (string | undefined)[] = [];
const REFRESH_PRINCIPAL = 'routes-test-refresh';
const apis = createServer(
    checkedServer((req, res) => {
        const url = new URL(req.url ?? '/', 'http://apis.test');
        // dfo-apis's no-store on every /v2 component and first-party read here, with a validator
        // on a component. The /api/presentation reads name their own.
        const cache = url.pathname.startsWith('/internal/')
            ? { 'cache-control': CACHE.noStore }
            : url.pathname.startsWith('/v2/')
              ? { 'cache-control': CACHE.componentWrite, etag: '"c0ffee"' }
              : {};
        const json = (body: unknown, headers: Record<string, string> = {}) =>
            res
                .writeHead(200, { 'content-type': 'application/json', ...cache, ...headers })
                .end(JSON.stringify(body));
        const problem = (status: number, code: string) =>
            res
                .writeHead(status, {
                    'content-type': 'application/problem+json',
                    'cache-control': CACHE.noStore,
                })
                .end(JSON.stringify(problemBody(status, code)));

        seen.push(`${req.method} ${url.pathname}${url.search}`);
        if (url.pathname.startsWith('/internal/')) {
            proofs.push(req.headers['x-dfo-principal'] as string | undefined);
        }

        if (url.pathname === SITEVERIFY.pathname) {
            let form = '';

            req.on('data', (chunk) => (form += chunk));
            req.on('end', () => {
                const sent = new URLSearchParams(form);

                guestTokens.push(sent.get('response'));
                json({
                    success:
                        sent.get('response') === 'solved' && sent.get('secret') === TURNSTILE_KEY,
                });
            });

            return;
        }

        if (req.method === 'POST' && url.pathname === '/v2/components') {
            const key = req.headers['idempotency-key'];

            req.resume();
            createKeys.push(key as string | undefined);

            return key
                ? json(
                      { ...COMPONENT_BASE, id: V2_CARD, kind: 'note', text: 'A note' },
                      { location: `/v2/components/${V2_CARD}` },
                  )
                : problem(400, 'request_invalid');
        }

        if (req.method === 'OPTIONS' && url.pathname === '/v2/components') {
            contractExempt(res, 'a CORS preflight, which the contract does not declare');

            return res
                .writeHead(200, {
                    'access-control-allow-origin': ORIGIN,
                    'access-control-allow-headers': req.headers['access-control-request-headers'],
                })
                .end();
        }

        const privateShare = url.pathname.startsWith('/internal/presentation/shares/');
        switch (url.pathname) {
            case `/internal/presentation/components/${V1_CARD}/legacy`:
                return json(savedDrawing());
            case `/api/presentation/components/${V1_CARD}`:
                return json(
                    { component_id: V1_CARD, revision: 3 },
                    { 'cache-control': 'no-cache' },
                );
            case `/internal/presentation/components/${V2_CARD}/drawing`:
            case `/v2/components/${V2_CARD}`:
                return json({ ...COMPONENT_BASE, id: V2_CARD, kind: 'line', revision: 3 });
            case `/api/presentation/components/${V1_CARD}/revisions/3/data`:
            case `/internal/presentation/components/${V1_CARD}/legacy/data`:
            case `/internal/presentation/shares/${SHARE}/slots/1/data`:
            case `/api/presentation/shares/${SHARE}/slots/1/data`:
                return res
                    .writeHead(200, {
                        'cache-control': privateShare ? 'no-cache' : CACHE.noStore,
                        etag: '"rows"',
                        'content-type': 'text/csv',
                        'content-disposition': 'attachment; filename="card.csv"',
                    })
                    .end('year,value\n2020,1\n');
            case `/internal/presentation/shares/${WITHDRAWN}`:
                return problem(410, 'version_withdrawn');
            case `/internal/presentation/shares/${SHARE}`:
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
                    slots: [{ slot: 1, card, ...(privateShare && { served_since: null }) }],
                });
            case `/internal/presentation/shares/${SHARE}/slots/1`:
            case `/api/presentation/shares/${SHARE}/slots/1`:
                return json(
                    {
                        ...componentRead(V1_CARD, 3, DATASET_FRAME),
                        frame: DATASET_FRAME,
                        freshness: 'current',
                        retention: null,
                    },
                    {
                        'cache-control': privateShare ? 'no-cache' : 'public, max-age=300',
                        etag: '"slot"',
                    },
                );
            case `/v2/components/${MOVED}`:
            case `/v2/components/${KEPT}`:
                return res
                    .writeHead(308, {
                        location: `/v2/components/${url.pathname.endsWith(KEPT) ? KEPT_PAGE : MOVED_PAGE}`,
                        'cache-control': CACHE.noStore,
                    })
                    .end();
            case `/internal/presentation/components/${MOVED_PAGE}/drawing`:
            case `/internal/presentation/components/${KEPT_PAGE}/drawing`:
                return json({
                    ...COMPONENT_BASE,
                    id: url.pathname.split('/').at(-2),
                    kind: 'page',
                    title: 'A share',
                    live: false,
                    items: [
                        url.pathname.includes(MOVED_PAGE) ? movedItem : slotItem(V2_CARD, 1, false),
                    ],
                });
            case `/internal/presentation/shares/${MOVED}`:
            case `/internal/presentation/shares/${KEPT}`:
            case `/api/presentation/shares/${MOVED}`:
            case `/api/presentation/shares/${KEPT}`:
                return json({
                    id: url.pathname.split('/').at(-1),
                    title: 'A share',
                    kind: 'canvas',
                    mode: 'snapshot',
                    revision: 1,
                    created_at: COMPONENT_BASE.created_at,
                    payload: { widgets: [], messages: [] },
                    slots: [
                        {
                            slot: 1,
                            ...(privateShare && { served_since: null }),
                            card: {
                                component_id: V1_CARD,
                                revision: 1,
                                frame: { spec_id: SLOT_SPEC, content_version: SLOT_CV },
                            },
                        },
                    ],
                });
            case `/internal/presentation/components/${PAGE}/drawing`:
            case `/v2/components/${PAGE}`:
                return pageItems
                    ? json({
                          ...COMPONENT_BASE,
                          id: PAGE,
                          kind: 'page',
                          title: 'A page',
                          items: pageItems,
                          live: pageLive,
                      })
                    : problem(410, 'component_withdrawn');
            default:
                problem(404, 'not_found');
        }
    }),
);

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
// The migrated database the server needs with component accounts on.
let reader: Reader;

before(async () => {
    if (!FIRST_SHARD) return;

    apis.listen(0, '127.0.0.1');
    await once(apis, 'listening');

    const base = {
        SEARCH_API_BASE: `http://127.0.0.1:${(apis.address() as AddressInfo).port}`,
        CALLER_HMAC_KEY: 'routes-test-key',
        VISITOR_LIMITS_ENABLED: 'true',
        // The deployed container's bind address, which no answer may name.
        HOSTNAME: '0.0.0.0',
        TRUSTED_PROXY_HOPS: '0',
        TURNSTILE_SECRET_KEY: TURNSTILE_KEY,
    };
    // Turnstile's own check is answered by the stub, whatever else is fetched.
    const verify = `const send = globalThis.fetch;
        globalThis.fetch = (url, init) =>
            send(String(url) === '${SITEVERIFY}' ? '${base.SEARCH_API_BASE}${SITEVERIFY.pathname}' : url, init);`;
    const signing = generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey;

    off = await startSite(undefined, base);
    reader = await makeReader();
    on = await startSite(reader, {
        ...base,
        V2_SEARCH_ENABLED: 'true',
        V2_VERSIONS_ENABLED: 'true',
        V2_COMPONENTS_ENABLED: 'true',
        V2_COMPONENT_SHARE_REDIRECTS_ENABLED: 'true',
        LIVE_REFRESH_PRINCIPAL: REFRESH_PRINCIPAL,
        V2_VISITOR_TOKENS_ENABLED: 'true',
        V2_COMPONENT_ACCOUNTS_ENABLED: 'true',
        DFO_TOKEN_ISSUER: ORIGIN,
        DFO_TOKEN_SIGNING_KEY: JSON.stringify({
            ...signing.export({ format: 'jwk' }),
            kid: 'routes-test',
        }),
        NODE_OPTIONS: `--import=data:text/javascript,${encodeURIComponent(verify)}`,
    });
});

after(async () => {
    await Promise.all([off?.stop(), on?.stop()]);
    await reader?.close();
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
        proofs.length = 0;
        const read = await ask(on.url, `/api/studio/components/${V2_CARD}?revision=3`);

        assert.equal(read.status, 200);
        assert.deepEqual(seen, [
            `GET /internal/presentation/components/${V2_CARD}/drawing?revision=3`,
        ]);
        assert.deepEqual(proofs, [REFRESH_PRINCIPAL]);
        assert.equal(read.headers['cache-control'], 'private, no-store');

        const legacy = await ask(on.url, `/api/studio/components/${V1_CARD}?revision=3`);

        assert.equal(legacy.status, 200);
        assert.equal(JSON.parse(legacy.body).revision, 3);
        assert.deepEqual(seen, [
            `GET /internal/presentation/components/${V1_CARD}/legacy?revision=3`,
        ]);
        const original = await ask(
            on.url,
            `/api/studio/components/${V1_CARD}/revisions/3/data?format=csv&bundle=false`,
        );
        assert.equal(original.status, 200);
        assert.equal(original.body, 'year,value\n2020,1\n');
        assert.deepEqual(seen, [
            `GET /internal/presentation/components/${V1_CARD}/legacy/data?revision=3&format=csv&bundle=false`,
        ]);
        assert.deepEqual(proofs, [REFRESH_PRINCIPAL, REFRESH_PRINCIPAL, REFRESH_PRINCIPAL]);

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

            if (path === `/embed/${SHARE}`) {
                const api = site === on ? '/internal' : '/api';
                assert.ok(seen.includes(`GET ${api}/presentation/shares/${SHARE}`), path);
                assert.equal(
                    seen.some((read) =>
                        read.startsWith(`GET /api/presentation/shares/${SHARE}/history?`),
                    ),
                    site === off,
                    path,
                );
            }

            if (site === on)
                assert.deepEqual(
                    seen.filter((read) => read.includes(' /api/')),
                    [],
                    path,
                );
            assert.equal(answer.status, 200, path);
            assert.equal(answer.headers['set-cookie'], undefined, path);
            const expected =
                site === on && path.endsWith('refresh?slot=1') ? 'no-cache' : cacheControl;
            assert.equal(answer.headers['cache-control'], expected, path);
        }

        // A page on the same server is issued one, so the absence above
        // is not a switch left off.
        assert.match(String((await ask(site.url, '/studio')).headers['set-cookie']), /dfo_v=/);
    }
});

test(
    'an equivalent legacy share moves to its page on the host it was asked on',
    routes,
    async () => {
        for (const surface of ['s', 'embed']) {
            const path = `/${surface}/${MOVED}`;

            for (const headers of [
                {},
                { host: 'other.test' },
                { 'x-forwarded-host': 'other.test' },
                { 'x-forwarded-host': 'other.test', 'x-forwarded-proto': 'http' },
            ]) {
                const moved = await ask(on.url, path, { headers });

                assert.equal(moved.status, 308, path);
                // A path alone, so the browser stays on the host it asked.
                assert.equal(moved.headers.location, `/${surface}/${MOVED_PAGE}`);
                assert.equal(moved.headers['cache-control'], 'private, no-store');
                assert.equal(moved.headers['set-cookie'], undefined);
            }

            // A query can pin a drawing the page does not show, so the legacy
            // share answers it, as it does every read with the switches off.
            for (const [site, asked] of [
                [on.url, `${path}?foot=host`],
                [off.url, path],
            ] as const) {
                const kept = await ask(site, asked);

                assert.equal(kept.status, 200, asked);
                assert.equal(kept.headers.location, undefined);
            }
        }
    },
);

test('a legacy share stays while its page holds a card with no drawing', routes, async () => {
    const reads: string[] = [];

    for (const surface of ['s', 'embed']) {
        const path = `/${surface}/${KEPT}`;
        const kept = await ask(on.url, path);

        assert.equal(kept.status, 200, path);
        assert.equal(kept.headers.location, undefined);
        reads.push(...seen);
    }

    assert.ok(
        reads.includes(`GET /internal/presentation/components/${KEPT_PAGE}/drawing?expand=items`),
    );
});

test(
    'a slot link and its embed follow a freeze, a replacement and a withdrawal',
    routes,
    async () => {
        const other = 'comp_00000000000000000000000004';
        const csv = () => ask(on.url, `/s/${PAGE}/data.csv?slot=1`);
        const embed = () => ask(on.url, `/embed/${PAGE}?slot=1`);

        for (const [item, value, live] of [
            [slotItem(V2_CARD, 3011, true), 3011, true],
            [slotItem(V2_CARD, 3011, false), 3011, false],
            [slotItem(other, 5077, false), 5077, false],
        ] as const) {
            pageItems = [item];
            pageLive = live;

            const file = await csv();

            assert.equal(file.status, 200);
            assert.equal(
                file.body,
                `stat_var,stat_var_label,time_period,value\r\nsv,Aid,2020,${value}\r\n`,
            );
            assert.match(
                (await embed()).body,
                new RegExp(`<td>${value.toLocaleString('en-GB')}</td>`),
            );
        }

        pageItems = null;

        const gone = await csv();

        assert.equal(gone.status, 410);
        assert.equal(codeOf(gone), 'component_withdrawn');
        assert.doesNotMatch((await embed()).body, /<td>/);
    },
);

test(
    'a guest registers once on the public host, and creates components under their own keys',
    routes,
    async () => {
        const register = (site: string, origin: string, token?: string, cookie = '') =>
            ask(site, '/api/guest', {
                method: 'POST',
                headers: {
                    origin,
                    'content-type': 'application/json',
                    'x-forwarded-for': '203.0.113.7',
                    ...(cookie && { cookie }),
                },
                body: JSON.stringify({ token }),
            });

        assert.equal((await register(off.url, ORIGIN)).status, 404);
        assert.equal(codeOf(await register(on.url, ORIGIN)), 'request_invalid');
        assert.equal(codeOf(await register(on.url, 'https://other.test')), 'cross_origin');
        assert.deepEqual(guestTokens, []);

        const failed = await register(on.url, ORIGIN, 'unsolved');

        assert.equal(codeOf(failed), 'request_invalid');
        assert.equal(failed.headers['set-cookie'], undefined);

        const issued = await register(on.url, ORIGIN, 'solved');
        const [cookie, ...others] = issued.headers['set-cookie'] ?? [];

        assert.equal(issued.status, 204);
        assert.equal(issued.headers['cache-control'], 'no-store');
        assert.deepEqual(others, []);
        assert.match(cookie ?? '', /^dfo_guest=guest_[a-z2-7]{26}\./);

        for (const attribute of [
            /; HttpOnly/i,
            /; Secure/i,
            /; SameSite=lax/i,
            /; Path=\/(?:;|$)/i,
        ]) {
            assert.match(cookie!, attribute);
        }

        // The cookie names the guest, who is not registered twice.
        const again = await register(on.url, ORIGIN, 'solved', cookie!.split(';', 1)[0]);

        assert.equal(again.status, 204);
        assert.equal(again.headers['set-cookie'], undefined);
        assert.deepEqual(guestTokens, ['unsolved', 'solved']);

        // A guest's create reaches the API with the key it was sent with, and
        // one with no key gets the API's refusal.
        const create = (site: string, key?: string) =>
            ask(site, '/v2/components', {
                method: 'POST',
                headers: {
                    origin: ORIGIN,
                    'content-type': 'application/json',
                    'x-forwarded-for': '203.0.113.7',
                    cookie: cookie!.split(';', 1)[0]!,
                    ...(key && { 'idempotency-key': key }),
                },
                body: JSON.stringify({ kind: 'note', text: 'A note' }),
            });
        const key = 'A-caller_key-0123456789';
        const made = await create(on.url, key);

        assert.equal(made.status, 200, made.body);
        assert.equal(JSON.parse(made.body).id, V2_CARD);

        const keyless = await create(on.url);

        assert.equal(keyless.status, 400);
        assert.equal(codeOf(keyless), 'request_invalid');
        assert.deepEqual(createKeys, [key, undefined]);

        const preflight = await ask(on.url, '/v2/components', {
            method: 'OPTIONS',
            headers: {
                origin: ORIGIN,
                'access-control-request-method': 'POST',
                'access-control-request-headers': 'content-type,idempotency-key',
            },
        });

        assert.equal(preflight.status, 200);
        assert.match(String(preflight.headers['access-control-allow-headers']), /idempotency-key/);

        assert.equal((await create(off.url, key)).status, 404);
        assert.equal(createKeys.length, 2);
    },
);

test(
    'a withdrawn historical share stays gone on the page, embed, metadata and download',
    routes,
    async () => {
        const metadata = await ask(on.url, `/api/share/${WITHDRAWN}`);
        assert.equal(metadata.status, 410, metadata.body);
        assert.equal(codeOf(metadata), 'version_withdrawn');
        for (const path of [`/s/${WITHDRAWN}`, `/embed/${WITHDRAWN}`, `/s/${WITHDRAWN}/download`]) {
            const response = await ask(on.url, path);
            assert.equal(response.status, 410, path);
            assert.match(response.headers['cache-control'] ?? '', /no-store/);
        }
    },
);

test(
    'an in-flight legacy operation returns to the share after Search switches over',
    routes,
    async () => {
        const path = `/s/${SHARE}/download/preparing?op=op_abc123&format=csv&bundle=false`;
        const earlier = await ask(off.url, path);
        assert.equal(earlier.status, 200);
        assert.match(earlier.body, /Preparing your download/);

        const migrated = await ask(on.url, path);
        assert.equal(migrated.status, 307);
        assert.equal(migrated.headers.location, `/s/${SHARE}`);
        assert.deepEqual(
            seen.filter((call) => call.includes(' /api/')),
            [],
        );
    },
);
