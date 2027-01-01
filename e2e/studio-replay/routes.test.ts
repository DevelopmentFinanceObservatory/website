/**
 * The addresses the browser and shared links use, asked of the production
 * build over a stub dfo-apis: which handler answers each once next.config's
 * rewrites and src/proxy.ts have run, and what a share read sends back. The
 * conversations in studioReplay.test.ts answer `/api/studio/*` themselves, so
 * they cannot show a path that reaches the wrong handler. With
 * STUDIO_REPLAY_SHARD set, the first shard runs it.
 */
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { createServer, request, type IncomingHttpHeaders } from 'node:http';
import type { AddressInfo } from 'node:net';
import test, { after, before } from 'node:test';

import { componentRead, DATASET_FRAME } from '../../src/lib/studio/test/fixtures/component-read.ts';

import { makeReader, type Reader } from './account.ts';
import { serviceSettings, startSite } from './site.ts';
import {
    CACHE,
    COMPONENT_BASE,
    datasetRef,
    problemBody,
} from '../../src/lib/test/contractBodies.ts';
import { checkedServer, contractExempt } from '../../src/lib/test/contractReplies.ts';
import { lineDrawing } from '../../src/lib/test/lineDrawing.ts';
import { SERVICE_TOKEN } from '../../src/lib/test/siteProof.ts';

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
const apis = createServer(
    checkedServer((req, res) => {
        const url = new URL(req.url ?? '/', 'http://apis.test');
        // dfo-apis's no-store on every /v2 component and first-party read here, with a validator
        // on a component.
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
            proofs.push(req.headers['x-dfo-service-token'] as string | undefined);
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
            case `/internal/presentation/components/${V2_CARD}/drawing`:
            case `/v2/components/${V2_CARD}`:
                return json({ ...COMPONENT_BASE, id: V2_CARD, kind: 'line', revision: 3 });
            case `/internal/presentation/components/${V1_CARD}/legacy/data`:
            case `/internal/presentation/shares/${SHARE}/slots/1/data`:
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
                    slots: [{ slot: 1, card, served_since: null }],
                });
            case `/internal/presentation/shares/${SHARE}/slots/1`:
                return json(
                    {
                        ...componentRead(V1_CARD, 3, DATASET_FRAME),
                        frame: DATASET_FRAME,
                        freshness: 'current',
                        retention: null,
                    },
                    {
                        'cache-control': 'no-cache',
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
                            served_since: null,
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

let site: Awaited<ReturnType<typeof startSite>>;
// The reader whose migrated database the server runs on.
let reader: Reader;

before(async () => {
    if (!FIRST_SHARD) return;

    apis.listen(0, '127.0.0.1');
    await once(apis, 'listening');

    const base = `http://127.0.0.1:${(apis.address() as AddressInfo).port}`;

    reader = await makeReader();
    site = await startSite(reader, {
        SEARCH_API_BASE: base,
        VISITOR_LIMITS_ENABLED: 'true',
        // The deployed container's bind address, which no answer may name.
        HOSTNAME: '0.0.0.0',
        TRUSTED_PROXY_HOPS: '0',
        TURNSTILE_SECRET_KEY: TURNSTILE_KEY,
        DFO_TOKEN_ISSUER: ORIGIN,
        // Turnstile's own check is answered by the stub.
        ...serviceSettings({ [String(SITEVERIFY)]: `${base}${SITEVERIFY.pathname}` }),
    });
});

after(async () => {
    await site?.stop();
    await reader?.close();
    apis.closeAllConnections();
    apis.close();
});

test(
    'a card and its file come from the v2 API, a legacy one from its internal reads',
    routes,
    async () => {
        proofs.length = 0;
        const read = await ask(site.url, `/api/studio/components/${V2_CARD}?revision=3`);

        assert.equal(read.status, 200);
        assert.deepEqual(seen, [
            `GET /internal/presentation/components/${V2_CARD}/drawing?revision=3`,
        ]);
        assert.deepEqual(proofs, [SERVICE_TOKEN]);
        assert.equal(read.headers['cache-control'], 'private, no-store');

        const legacy = await ask(site.url, `/api/studio/components/${V1_CARD}?revision=3`);

        assert.equal(legacy.status, 200);
        assert.equal(JSON.parse(legacy.body).revision, 3);
        assert.deepEqual(seen, [
            `GET /internal/presentation/components/${V1_CARD}/legacy?revision=3`,
        ]);
        const original = await ask(
            site.url,
            `/api/studio/components/${V1_CARD}/revisions/3/data?format=csv&bundle=false`,
        );
        assert.equal(original.status, 200);
        assert.equal(original.body, 'year,value\n2020,1\n');
        assert.deepEqual(seen, [
            `GET /internal/presentation/components/${V1_CARD}/legacy/data?revision=3&format=csv&bundle=false`,
        ]);
        assert.deepEqual(proofs, [SERVICE_TOKEN, SERVICE_TOKEN, SERVICE_TOKEN]);

        const rows = await ask(
            site.url,
            `/api/studio/components/${V2_CARD}/revisions/3/data?format=csv&bundle=false`,
        );

        assert.equal(rows.status, 200);
        assert.equal(seen.length, 1);
        assert.match(seen[0]!, new RegExp(`^GET /v2/components/${V2_CARD}\\?`));

        const bundle = await ask(
            site.url,
            `/api/studio/components/${V2_CARD}/revisions/3/data?format=csv&bundle=true`,
        );

        assert.equal(bundle.status, 307);
        assert.match(bundle.headers.location ?? '', new RegExp(`^/s/${V2_CARD}/download\\?`));
    },
);

test('every other Studio path keeps the harness proxy', routes, async () => {
    const turn = await ask(site.url, '/api/studio/turn', { method: 'OPTIONS' });

    // The proxy names the methods a harness route takes, and reads nothing.
    assert.equal(turn.status, 204);
    assert.match(turn.headers.allow ?? '', /POST/);
    assert.equal((await ask(site.url, '/api/studio/unknown')).status, 404);
});

test('a share read outside the pages keeps its caching and gets no cookie', routes, async () => {
    // What each answers, as it does with no proxy in front of it.
    for (const [path, cacheControl] of [
        [`/embed/${SHARE}`, 'private, no-cache, no-store, max-age=0, must-revalidate'],
        [`/s/${SHARE}/data.csv?slot=1`, 'no-store'],
        [`/api/share/${SHARE}/embed-fallback`, 'no-store'],
        [`/api/share/${SHARE}/cards/w1/data?slot=1`, 'no-store'],
        [`/api/share/${SHARE}/cards/w1/refresh?slot=1`, 'no-cache'],
    ] as const) {
        const answer = await ask(site.url, path);

        if (path === `/embed/${SHARE}`) {
            assert.ok(seen.includes(`GET /internal/presentation/shares/${SHARE}`), path);
        }

        assert.deepEqual(
            seen.filter((read) => read.includes(' /api/')),
            [],
            path,
        );
        assert.equal(answer.status, 200, path);
        assert.equal(answer.headers['set-cookie'], undefined, path);
        assert.equal(answer.headers['cache-control'], cacheControl, path);
    }

    // A page on the same server is issued one, so the absence above is not
    // a setting left out.
    assert.match(String((await ask(site.url, '/studio')).headers['set-cookie']), /dfo_v=/);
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
                const moved = await ask(site.url, path, { headers });

                assert.equal(moved.status, 308, path);
                // A path alone, so the browser stays on the host it asked.
                assert.equal(moved.headers.location, `/${surface}/${MOVED_PAGE}`);
                assert.equal(moved.headers['cache-control'], 'private, no-store');
                assert.equal(moved.headers['set-cookie'], undefined);
            }

            // A query can pin a drawing the page does not show, so the legacy
            // share answers it.
            const kept = await ask(site.url, `${path}?foot=host`);

            assert.equal(kept.status, 200, path);
            assert.equal(kept.headers.location, undefined);
        }
    },
);

test('a legacy share stays while its page holds a card with no drawing', routes, async () => {
    const reads: string[] = [];

    for (const surface of ['s', 'embed']) {
        const path = `/${surface}/${KEPT}`;
        const kept = await ask(site.url, path);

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
        const csv = () => ask(site.url, `/s/${PAGE}/data.csv?slot=1`);
        const embed = () => ask(site.url, `/embed/${PAGE}?slot=1`);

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
        const register = (origin: string, token?: string, cookie = '') =>
            ask(site.url, '/api/guest', {
                method: 'POST',
                headers: {
                    origin,
                    'content-type': 'application/json',
                    'x-forwarded-for': '203.0.113.7',
                    ...(cookie && { cookie }),
                },
                body: JSON.stringify({ token }),
            });

        assert.equal(codeOf(await register(ORIGIN)), 'request_invalid');
        assert.equal(codeOf(await register('https://other.test')), 'cross_origin');
        assert.deepEqual(guestTokens, []);

        const failed = await register(ORIGIN, 'unsolved');

        assert.equal(codeOf(failed), 'request_invalid');
        assert.equal(failed.headers['set-cookie'], undefined);

        const issued = await register(ORIGIN, 'solved');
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
        const again = await register(ORIGIN, 'solved', cookie!.split(';', 1)[0]);

        assert.equal(again.status, 204);
        assert.equal(again.headers['set-cookie'], undefined);
        assert.deepEqual(guestTokens, ['unsolved', 'solved']);

        // A guest's create reaches the API with the key it was sent with, and
        // one with no key gets the API's refusal.
        const create = (key?: string) =>
            ask(site.url, '/v2/components', {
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
        const made = await create(key);

        assert.equal(made.status, 200, made.body);
        assert.equal(JSON.parse(made.body).id, V2_CARD);

        const keyless = await create();

        assert.equal(keyless.status, 400);
        assert.equal(codeOf(keyless), 'request_invalid');
        assert.deepEqual(createKeys, [key, undefined]);

        const preflight = await ask(site.url, '/v2/components', {
            method: 'OPTIONS',
            headers: {
                origin: ORIGIN,
                'access-control-request-method': 'POST',
                'access-control-request-headers': 'content-type,idempotency-key',
            },
        });

        assert.equal(preflight.status, 200);
        assert.match(String(preflight.headers['access-control-allow-headers']), /idempotency-key/);
    },
);

test(
    'a withdrawn historical share stays gone on the page, embed, metadata and download',
    routes,
    async () => {
        const metadata = await ask(site.url, `/api/share/${WITHDRAWN}`);
        assert.equal(metadata.status, 410, metadata.body);
        assert.equal(codeOf(metadata), 'version_withdrawn');
        for (const path of [`/s/${WITHDRAWN}`, `/embed/${WITHDRAWN}`, `/s/${WITHDRAWN}/download`]) {
            const response = await ask(site.url, path);
            assert.equal(response.status, 410, path);
            assert.match(response.headers['cache-control'] ?? '', /no-store/);
        }
    },
);

test('a preparing page of a retired operation returns to the share', routes, async () => {
    const path = `/s/${SHARE}/download/preparing?op=op_abc123&format=csv&bundle=false`;
    const migrated = await ask(site.url, path);
    assert.equal(migrated.status, 307);
    assert.equal(migrated.headers.location, `/s/${SHARE}`);
    assert.deepEqual(
        seen.filter((call) => call.includes(' /api/')),
        [],
    );
});
