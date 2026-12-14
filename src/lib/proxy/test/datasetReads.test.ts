/**
 * forwardDatasets() serves the Datasets read routes for pages: a file's
 * storage redirect followed and streamed within bounds, Cache-Control and
 * Cache-Tag by route and tier, revalidation, CORS for any origin, and one
 * `gateway.delivery` line per read. Every other datasets route is forwarded
 * untouched.
 */
import '../../test/serverModules.ts';

import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import test, { mock } from 'node:test';

import type { NextRequest } from 'next/server';

// The caller settings forward() and the delivery line both read at import.
process.env.DFO_CALLER_PRINCIPAL = 'principal-secret';
process.env.CALLER_HMAC_KEY = 'caller-key';

const { dropPerRequestHeaders, forwardDatasets, isDfoOrigin } = await import('../datasetReads.ts');
const { accessDeps } = await import('../forward.ts');
const { registerRequestLogging } = await import('../requestLog.ts');

const SPEC = 'spec_abc';
const CV = 'cv_123';
// A derived frame's ids, shaped as dfo-apis mints them.
const OPS = 'ops_0123456789abcdef0123456789abcdef';
const OCV = 'ocv_fedcba9876543210fedcba9876543210';
const PARQUET = Buffer.concat([Buffer.from('PAR1'), Buffer.alloc(4096, 7), Buffer.from('PAR1')]);
const STORED_ETAG = '"stored-etag"';
const MANIFEST_ETAG = '"manifest-etag"';
const MANIFEST_TRACE = 'trace-of-one-request';
const CURRENT_ETAG = '"current-etag"';
const FILE_TRACE = 'trace-of-a-file-link';
const CLIENT_ADDRESS = '203.0.113.7';
// What dfo-apis sends on a route the gateway does not handle as a read.
const OTHER_CACHE_CONTROL = 'private, max-age=5';
// What dfo-apis sends on a heads 200: unlike any lifetime the gateway sets itself.
const HEADS_CACHE_CONTROL = 'public, max-age=300';
const HEADS_TRACE = 'trace-of-a-heads-check';
const OTHER_SPEC = 'spec_other';
const HEADS_OF_SPEC = `heads?spec_id=${SPEC}`;
// A storable answer varies on the credential headers, so no cache answers a
// keyed call with an anonymous copy, and not on Origin, since every origin
// gets the same keyless answer.
const CACHED_VARY = 'Authorization, X-API-Key';

// Storage responses held open, for the streaming test to finish.
const held: ServerResponse[] = [];
const storageRequests: Record<string, string | string[] | undefined>[] = [];
const apisRequests: Record<string, string | string[] | undefined>[] = [];
// The query string of each heads read dfo-apis received.
const headsQueries: string[] = [];

// One server plays dfo-apis under /api/datasets/ and storage under /bucket/.
// A heads HEAD answers 405, as dfo-apis registers heads for GET only.
// A file digest picks the upstream's answer: `<tier>` redirects to a stored
// object with that tier header (`none` sends none), `elsewhere` redirects off
// storage, `denied` to a stored object that answers 403, `slow` to one that
// sends its first chunk and is held, `stall` to one that sends its first
// chunk and never more, and `hang` to one that never answers. The stored
// object answers 304 to its own ETag. The selector redirects, or answers
// itself for `format=rendered`. A path that is not a known spec and a cv_
// version answers 200 with OTHER_CACHE_CONTROL. A derived path answers as a
// spec's does with OPS and an ocv_ version in place of SPEC and a cv_ one,
// for its files route only.
const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://upstream.test');
    const derived = url.pathname.startsWith('/api/datasets/derived/');
    // A derived path read as the spec path it mirrors.
    const parts = url.pathname.split('/').filter((_, i) => !derived || i !== 3);
    const [, api, , spec, cv, selector, digest] = parts;

    if (api === 'bucket') {
        storageRequests.push(req.headers);

        if (url.pathname === '/bucket/denied') {
            res.writeHead(403, { 'content-type': 'application/xml' }).end('<Error/>');
        } else if (url.pathname === '/bucket/hang') {
            // Never answers; the server's teardown closes it.
        } else if (url.pathname === '/bucket/slow' || url.pathname === '/bucket/stall') {
            res.writeHead(200, { 'content-type': 'application/vnd.apache.parquet' });
            res.write(PARQUET.subarray(0, 4));

            if (url.pathname === '/bucket/slow') {
                held.push(res);
            }
        } else if (req.headers['if-none-match'] === STORED_ETAG) {
            res.writeHead(304, { etag: STORED_ETAG }).end();
        } else {
            res.writeHead(200, {
                'content-type': 'application/vnd.apache.parquet',
                'content-length': PARQUET.byteLength,
                etag: STORED_ETAG,
                'x-goog-hash': 'crc32c=x',
            });
            res.end(PARQUET);
        }

        return;
    }

    apisRequests.push(req.headers);

    if (spec === 'heads' && cv === undefined && req.method === 'HEAD') {
        // dfo-apis serves heads to GET only.
        res.writeHead(405, { allow: 'GET', 'content-type': 'application/json' }).end('{}');

        return;
    }

    if (spec === 'heads' && cv === undefined && req.method === 'GET') {
        // The heads check: a spec_ id names its version, SPEC's CV and null for
        // any other; no id, or an id that is not spec_, is refused.
        const ids = url.searchParams.getAll('spec_id');

        headsQueries.push(url.search);

        if (ids.length === 0 || ids.some((id) => !id.startsWith('spec_'))) {
            res.writeHead(400, {
                'content-type': 'application/problem+json',
                'cache-control': 'no-store',
                'x-dfo-trace-id': HEADS_TRACE,
            }).end('{"code": "request_invalid"}');
        } else {
            res.writeHead(200, {
                'content-type': 'application/json',
                'cache-control': HEADS_CACHE_CONTROL,
                'x-dfo-trace-id': HEADS_TRACE,
                'server-timing': 'db;dur=3',
            });
            res.end(
                JSON.stringify({
                    heads: ids.map((id) => ({
                        spec_id: id,
                        content_version: id === SPEC ? CV : null,
                    })),
                }),
            );
        }

        return;
    }

    if (spec === SPEC && cv === undefined) {
        // The spec's current read. `mode` picks the answer: `legacy` sends
        // none of the new headers, `accepted` a 202, `missing` a 404. `etag`
        // names the entity tag the answer carries and matches.
        const mode = url.searchParams.get('mode');
        const tag = url.searchParams.get('etag') ?? CURRENT_ETAG;

        if (mode === 'accepted') {
            res.writeHead(202, {
                'content-type': 'application/json',
                'cache-control': 'no-store',
                'retry-after': '2',
            }).end('{}');
        } else if (mode === 'missing') {
            res.writeHead(404, { 'content-type': 'application/problem+json' }).end('{}');
        } else {
            const named =
                mode === 'legacy'
                    ? {}
                    : { 'x-dfo-freshness': 'pending', 'x-dfo-content-version': CV };

            if (req.headers['if-none-match'] === tag) {
                res.writeHead(304, { etag: tag, ...named }).end();
            } else {
                res.writeHead(200, {
                    'content-type': 'application/json',
                    'cache-control': 'no-cache',
                    etag: tag,
                    'x-dfo-trace-id': MANIFEST_TRACE,
                    ...named,
                });
                res.end('{"artifacts": []}');
            }
        }

        return;
    }

    if (
        spec !== (derived ? OPS : SPEC) ||
        !cv?.startsWith(derived ? 'ocv_' : 'cv_') ||
        parts.length > 7 ||
        (derived && selector !== 'files')
    ) {
        res.writeHead(200, {
            'content-type': 'application/json',
            'cache-control': OTHER_CACHE_CONTROL,
        });
        res.end('{}');
    } else if (cv !== (derived ? OCV : CV)) {
        res.writeHead(404, { 'content-type': 'application/problem+json' }).end('{}');
    } else if (selector === undefined && req.headers['if-none-match'] === MANIFEST_ETAG) {
        res.writeHead(304, { etag: MANIFEST_ETAG }).end();
    } else if (selector === undefined) {
        res.writeHead(200, {
            'content-type': 'application/json',
            'cache-control': 'no-store',
            etag: MANIFEST_ETAG,
            'x-dfo-trace-id': MANIFEST_TRACE,
            'server-timing': 'app;dur=12',
        });
        res.end('{"artifacts": []}');
    } else if (selector === 'file' && url.searchParams.get('format') === 'rendered') {
        res.writeHead(200, { 'content-type': 'text/csv' }).end('a,b\n');
    } else if (selector === 'file') {
        res.writeHead(302, { location: `${base}/bucket/selected`, 'cache-control': 'no-store' });
        res.end();
    } else if (digest === 'elsewhere') {
        res.writeHead(302, { location: 'https://example.org/object', 'cache-control': 'no-store' });
        res.end();
    } else {
        const object = ['denied', 'slow', 'stall', 'hang'].includes(digest!) ? digest : 'object';

        res.writeHead(302, {
            location: `${base}/bucket/${object}`,
            'cache-control': 'no-store',
            'x-dfo-trace-id': FILE_TRACE,
            ...(digest === 'none' || !digest ? {} : { 'x-dfo-artifact-tier': digest }),
        });
        res.end();
    }
});

server.listen(0, '127.0.0.1');
await once(server, 'listening');
test.after(() => {
    server.closeAllConnections();
    server.close();
});

const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

// forward() names the caller only to dfo-apis, read from SEARCH_API_BASE per call.
process.env.SEARCH_API_BASE = base;

// Every read logs a line; the log tests read them from here. Failures log
// at error level.
const logged = mock.method(console, 'log', () => {});
const loggedErrors = mock.method(console, 'error', () => {});
const lines = (calls: { arguments: unknown[] }[]) =>
    calls.map((c) => JSON.parse(String(c.arguments[0])));
const loggedReads = () => lines(logged.mock.calls).filter((e) => e.message === 'gateway.delivery');

const call = (
    rest: string,
    {
        method = 'GET',
        headers = {},
        storageBounds,
        surface,
    }: {
        method?: string;
        headers?: Record<string, string>;
        storageBounds?: { headersMs: number; stallMs: number };
        surface?: 'datasets';
    } = {},
): Promise<Response> =>
    forwardDatasets(
        new Request(`http://site.test/api/v1/datasets/${rest}`, {
            method,
            headers: { 'x-forwarded-for': CLIENT_ADDRESS, ...headers },
        }) as NextRequest,
        {
            segments: rest.split('?')[0]!.split('/'),
            target: `${base}/api/datasets/${rest}`,
            unreachable: 'The Datasets API is unreachable.',
            storageOrigin: base,
            storageBounds,
            surface,
        },
    );

const file = (digest: string) => `${SPEC}/${CV}/files/${digest}`;
const derivedFile = (digest: string) => `derived/${OPS}/${OCV}/files/${digest}`;

const SHORT_BOUNDS = { headersMs: 100, stallMs: 100 };

// A Cache-Control header's directives, by name; a bare directive maps to ''.
const directives = (header: string | null): Map<string, string> =>
    new Map(
        (header ?? '').split(',').map((part) => {
            const [name = '', value = ''] = part.trim().split('=');

            return [name.toLowerCase(), value];
        }),
    );

const cacheControlOf = async (rest: string): Promise<string | null> => {
    const res = await call(rest);

    assert.equal(res.status, 200);
    await res.body?.cancel();

    return res.headers.get('cache-control');
};

test('file: follows the storage redirect and relays the bytes and their headers', async () => {
    const res = await call(file('pinned'), { headers: { 'x-dfo-client': 'ts/1.0' } });

    assert.equal(res.status, 200);
    assert.deepEqual(Buffer.from(await res.arrayBuffer()), PARQUET);
    assert.equal(res.headers.get('content-type'), 'application/vnd.apache.parquet');
    assert.equal(res.headers.get('content-length'), String(PARQUET.byteLength));
    assert.equal(res.headers.get('etag'), STORED_ETAG);
    assert.equal(res.headers.get('location'), null);
    assert.equal(res.headers.get('x-dfo-artifact-tier'), null);
    assert.equal(res.headers.get('x-goog-hash'), null);
    // The storage hop carries nothing of the caller's.
    assert.equal(storageRequests.at(-1)?.['x-dfo-client'], undefined);
});

test('derived file: follows the storage redirect and logs its own door', async () => {
    logged.mock.resetCalls();
    const res = await call(derivedFile('working'));

    assert.equal(res.status, 200);
    assert.deepEqual(Buffer.from(await res.arrayBuffer()), PARQUET);
    assert.equal(res.headers.get('etag'), STORED_ETAG);
    assert.equal(res.headers.get('location'), null);

    const [entry] = loggedReads();

    assert.equal(entry.door, 'derived_files');
    assert.equal(entry.spec_id, OPS);
    assert.equal(entry.content_version, OCV);
    assert.equal(entry.digest, 'working');
    assert.equal(entry.trace_id, FILE_TRACE);
    assert.equal(entry.tier, 'working');
});

for (const [name, path, version] of [
    ['file', file, CV],
    ['derived file', derivedFile, OCV],
] as const) {
    for (const digest of ['pinned', 'working', 'none']) {
        test(`${name}: a ${digest} tier is cached publicly and tagged`, async () => {
            const res = await call(path(digest));

            assert.equal(res.status, 200);
            assert.ok(directives(res.headers.get('cache-control')).has('public'));
            assert.equal(res.headers.get('cache-tag'), version);
            await res.body?.cancel();
        });
    }
}

test('file: a pinned file is held longer than a working or untiered one', async () => {
    const pinned = directives(await cacheControlOf(file('pinned')));
    const working = await cacheControlOf(file('working'));

    assert.equal(await cacheControlOf(file('none')), working);
    assert.ok(Number(pinned.get('s-maxage')) > Number(directives(working).get('s-maxage')));
    assert.ok(Number(pinned.get('max-age')) > Number(directives(working).get('max-age')));
});

test('derived file: every tier is held as a working dataset file, and the line keeps the tier', async () => {
    const working = await cacheControlOf(file('working'));

    logged.mock.resetCalls();

    for (const tier of ['pinned', 'working', 'none']) {
        assert.equal(await cacheControlOf(derivedFile(tier)), working);
    }

    assert.deepEqual(
        loggedReads().map((entry) => entry.tier),
        ['pinned', 'working', null],
    );
});

for (const [name, rest, status] of [
    ['a file redirect off storage', file('elsewhere'), 302],
    ['a derived file redirect off storage', derivedFile('elsewhere'), 302],
    ['a file storage refuses', file('denied'), 302],
    ['the selector', `${SPEC}/${CV}/file?format=csv`, 302],
    ['a selector that answers itself', `${SPEC}/${CV}/file?format=rendered`, 200],
    ['a missing file', `${SPEC}/cv_other/files/pinned`, 404],
    ['a missing manifest', `${SPEC}/cv_other`, 404],
] as const) {
    test(`${name} is relayed as ${status}, no-store and untagged`, async () => {
        const res = await call(rest);

        assert.equal(res.status, status);
        assert.equal(res.headers.get('cache-control'), 'no-store');
        assert.equal(res.headers.get('cache-tag'), null);
        assert.equal(res.headers.get('vary'), null);
        assert.equal(res.headers.get('access-control-allow-origin'), '*');

        if (status === 302) {
            assert.ok(res.headers.get('location'));
        }

        await res.body?.cancel();
    });
}

test('manifest: a 200 is cached as briefly as a working file, and tagged', async () => {
    const res = await call(`${SPEC}/${CV}`);

    assert.equal(res.status, 200);
    assert.equal(res.headers.get('cache-control'), await cacheControlOf(file('working')));
    assert.equal(res.headers.get('cache-tag'), CV);
    assert.deepEqual(await res.json(), { artifacts: [] });
});

for (const [name, rest] of [
    ['an export', 'exports/exp_x'],
    ['a path below an operation', 'operations/op_x/extra'],
    ['a version list', `${SPEC}/versions`],
    ['an options list', `${SPEC}/options`],
    ['a path below a file', `${file('pinned')}/extra`],
    ['a spec id in the wrong case', `Spec_abc/${CV}`],
    ['a path below a derived file selector', `derived/${OPS}/${OCV}/file/extra`],
    ['a path below a derived file', `${derivedFile('pinned')}/extra`],
    ['a derived id in the wrong case', `derived/Ops_${OPS.slice(4)}/${OCV}/files/pinned`],
    ['a spec id where a derived id goes', `derived/${SPEC}/${OCV}/files/pinned`],
    ['a derived version in the wrong case', `derived/${OPS}/Ocv_${OCV.slice(4)}/files/pinned`],
    ['a dataset version where a derived version goes', `derived/${OPS}/${CV}/files/pinned`],
    ['a path below heads', `heads/extra?spec_id=${SPEC}`],
] as const) {
    test(`other routes: ${name} is forwarded with no read handling`, async () => {
        logged.mock.resetCalls();
        const res = await call(rest, { headers: { origin: 'http://localhost:3000' } });

        assert.equal(res.status, 200);
        assert.equal(res.headers.get('cache-control'), OTHER_CACHE_CONTROL);
        assert.equal(res.headers.get('cache-tag'), null);
        // A private copy varies on the credential headers too.
        assert.equal(res.headers.get('vary'), CACHED_VARY);
        assert.equal(res.headers.get('access-control-allow-origin'), null);
        await res.arrayBuffer();
        assert.equal(loggedReads().length, 0);
    });
}

test('cache: a cacheable answer drops the headers of the request that filled it', async () => {
    const origin = 'http://localhost:3000';
    const cached = await call(`${SPEC}/${CV}`, { headers: { origin } });
    const uncached = await call(`${SPEC}/cv_other`, { headers: { origin } });

    assert.equal(cached.status, 200);
    assert.equal(cached.headers.get('x-dfo-trace-id'), null);
    assert.equal(cached.headers.get('server-timing'), null);
    assert.doesNotMatch(cached.headers.get('access-control-expose-headers')!, /Trace|RateLimit/i);
    assert.match(uncached.headers.get('access-control-expose-headers')!, /X-RateLimit-Remaining/);
    await Promise.all([cached.body?.cancel(), uncached.body?.cancel()]);
});

test('cache: dropPerRequestHeaders drops rate-limit, trace and timing headers only', () => {
    const headers = new Headers({
        'X-RateLimit-Limit': '120',
        'X-RateLimit-Remaining': '119',
        'X-RateLimit-Reset': '30',
        'X-DFO-Trace-Id': 't',
        'Server-Timing': 'app;dur=1',
        ETag: '"e"',
        'Content-Type': 'application/json',
    });

    dropPerRequestHeaders(headers);
    assert.deepEqual([...headers.keys()], ['content-type', 'etag']);
});

test('cache: a counted cacheable read logs its limit tier, and the tier header leaves with no client', async (t) => {
    logged.mock.resetCalls();
    t.after(registerRequestLogging());

    let named: string | null = null;
    // A route handler's answer, written to the client as Next writes it.
    const site = createServer(async (_req, res) => {
        const answer = await call(`${SPEC}/${CV}`, { surface: 'datasets' });

        named = answer.headers.get('x-dfo-limit-tier');
        answer.headers.forEach((value, name) => res.appendHeader(name, [value]));
        res.statusCode = answer.status;
        res.end(Buffer.from(await answer.arrayBuffer()));
    });

    site.listen(0, '127.0.0.1');
    await once(site, 'listening');
    t.after(() => {
        site.closeAllConnections();
        site.close();
    });

    const port = (site.address() as AddressInfo).port;
    const res = await fetch(`http://127.0.0.1:${port}/api/v1/datasets/${SPEC}/${CV}`);

    await res.arrayBuffer();
    assert.equal(res.status, 200);
    assert.ok(directives(res.headers.get('cache-control')).has('public'));
    assert.equal(res.headers.get('x-dfo-limit-tier'), null);

    // The close listener writes the line after the response ends.
    const requestLine = async () => {
        for (let waits = 0; waits < 200; waits += 1) {
            const line = lines(logged.mock.calls).find(
                (e) => e.message === 'request' && e.path === `/api/v1/datasets/${SPEC}/${CV}`,
            );

            if (line) {
                return line;
            }

            await new Promise((resolve) => setTimeout(resolve, 5));
        }

        return undefined;
    };
    const line = await requestLine();

    assert.ok(named);
    assert.equal(line?.tier, named);
});

test('revalidation: a manifest relays dfo-apis 304 with the 200 cache headers', async () => {
    const fresh = await call(`${SPEC}/${CV}`);
    const res = await call(`${SPEC}/${CV}`, { headers: { 'if-none-match': MANIFEST_ETAG } });

    assert.equal(res.status, 304);
    assert.equal(res.headers.get('etag'), MANIFEST_ETAG);
    assert.equal(res.headers.get('cache-control'), fresh.headers.get('cache-control'));
    assert.equal(res.headers.get('cache-tag'), CV);
    await fresh.body?.cancel();
});

for (const [name, path, version] of [
    ['file', file, CV],
    ['derived file', derivedFile, OCV],
] as const) {
    test(`revalidation: a ${name} sends If-None-Match to storage and relays its 304`, async () => {
        const fresh = await call(path('pinned'));
        const res = await call(path('pinned'), { headers: { 'if-none-match': STORED_ETAG } });

        assert.equal(storageRequests.at(-1)?.['if-none-match'], STORED_ETAG);
        assert.equal(res.status, 304);
        assert.equal(res.headers.get('etag'), STORED_ETAG);
        assert.equal(res.headers.get('cache-control'), fresh.headers.get('cache-control'));
        assert.equal(res.headers.get('cache-tag'), version);
        await fresh.body?.cancel();
    });
}

test(
    'storage: no headers in time falls back to the 302, no-store, and logs an error',
    // Without the bound the call never ends, hence the timeout.
    { timeout: 2000 },
    async () => {
        loggedErrors.mock.resetCalls();
        const res = await call(file('hang'), { storageBounds: SHORT_BOUNDS });

        assert.equal(res.status, 302);
        assert.equal(res.headers.get('cache-control'), 'no-store');
        assert.ok(res.headers.get('location'));
        await res.body?.cancel();

        const [entry] = lines(loggedErrors.mock.calls);

        assert.equal(entry.severity, 'ERROR');
        assert.equal(entry.message, 'gateway.delivery_failed');
        assert.equal(entry.path, `/api/v1/datasets/${file('hang')}`);
        assert.equal(entry.trace_id, FILE_TRACE);
        assert.equal(entry.error, 'TimeoutError');
    },
);

test('storage: a refusal logs an error with the storage status', async () => {
    loggedErrors.mock.resetCalls();
    const res = await call(file('denied'));

    await res.body?.cancel();

    const [entry] = lines(loggedErrors.mock.calls);

    assert.equal(entry.message, 'gateway.delivery_failed');
    assert.equal(entry.storage_status, 403);
});

test(
    'storage: a body that stalls ends in an error, logged with its cause',
    // Without the bound the call never ends, hence the timeout.
    { timeout: 2000 },
    async () => {
        loggedErrors.mock.resetCalls();
        const res = await call(file('stall'), { storageBounds: SHORT_BOUNDS });
        const reader = res.body!.getReader();

        assert.deepEqual(Buffer.from((await reader.read()).value!), PARQUET.subarray(0, 4));
        await assert.rejects(reader.read(), { name: 'StorageStallError' });

        const [entry] = lines(loggedErrors.mock.calls);

        assert.equal(entry.severity, 'ERROR');
        assert.equal(entry.message, 'gateway.delivery');
        assert.equal(entry.door, 'files');
        assert.equal(entry.digest, 'stall');
        assert.equal(entry.trace_id, FILE_TRACE);
        assert.equal(entry.caller, apisRequests.at(-1)?.['x-dfo-caller']);
        assert.equal(entry.caller_source, 'vouched');
        assert.equal(entry.served_by, 'gateway');
        assert.equal(entry.status, 200);
        assert.equal(entry.complete, false);
        assert.equal(entry.bytes, 4);
        assert.match(entry.error, /^StorageStallError/);
    },
);

test('log: a client that cancels the body is logged at info, incomplete', async () => {
    logged.mock.resetCalls();
    loggedErrors.mock.resetCalls();
    const res = await call(file('slow'));

    await res.body!.cancel();
    held.pop()!.end();

    const [entry] = loggedReads();

    assert.equal(entry.severity, 'INFO');
    assert.equal(entry.complete, false);
    assert.equal(loggedErrors.mock.callCount(), 0);
});

// A gateway that buffered the file would never answer, hence the timeout.
test(
    'file: the first stored chunk reaches the client before storage finishes',
    { timeout: 5000 },
    async () => {
        const res = await call(file('slow'));
        const reader = res.body!.getReader();
        const first = await reader.read();

        assert.deepEqual(Buffer.from(first.value!), PARQUET.subarray(0, 4));

        const rest = reader.read();

        held.pop()!.end(PARQUET.subarray(4));
        assert.deepEqual(Buffer.from((await rest).value!), PARQUET.subarray(4));
        await reader.cancel();
    },
);

for (const [origin, allowed] of [
    ['https://developmentfinance.org', true],
    ['https://www.developmentfinance.org', true],
    ['https://preview.developmentfinance.org', true],
    ['http://localhost:3000', true],
    ['https://dfo-prototypes.one-org.workers.dev', true],
    ['https://pr-163-dfo-prototypes.one-org.workers.dev', true],
    ['https://06509654-dfo-prototypes.one-org.workers.dev', true],
    ['http://developmentfinance.org', false],
    ['https://developmentfinance.org.example.com', false],
    ['https://dfo-prototypes.one-org.workers.dev.example.com', false],
    ['https://pr-1-dfo-prototypes.other.workers.dev', false],
    ['https://evildfo-prototypes.one-org.workers.dev', false],
    ['http://localhost:4000', false],
    ['null', false],
] as const) {
    test(`isDfoOrigin: ${origin} is ${allowed ? 'allowed' : 'refused'}`, () => {
        assert.equal(isDfoOrigin(origin), allowed);
    });
}

const FOREIGN = 'https://example.org';

for (const [name, rest, cacheControl] of [
    ['a pinned file', file('pinned'), 'public, max-age=3600, s-maxage=31536000'],
    ['a latest read', SPEC, 'public, max-age=60, s-maxage=60'],
    ['a heads read', HEADS_OF_SPEC, HEADS_CACHE_CONTROL],
    ['an operation', 'operations/op_x', OTHER_CACHE_CONTROL],
    ['a derived manifest', `derived/${OPS}/${OCV}`, OTHER_CACHE_CONTROL],
    ['a derived file selector', `derived/${OPS}/${OCV}/file?format=parquet`, OTHER_CACHE_CONTROL],
] as const) {
    for (const origin of ['https://pr-163-dfo-prototypes.one-org.workers.dev', FOREIGN, null]) {
        test(`cors: ${name} with no key answers ${origin ?? 'no origin'} with any origin, cached as before`, async () => {
            logged.mock.resetCalls();
            const res = await call(rest, { headers: origin === null ? {} : { origin } });

            assert.equal(res.status, 200);
            assert.equal(res.headers.get('access-control-allow-origin'), '*');
            assert.equal(res.headers.get('access-control-allow-credentials'), null);
            assert.match(res.headers.get('access-control-expose-headers') ?? '', /\bETag\b/);
            assert.equal(res.headers.get('cache-control'), cacheControl);
            assert.equal(res.headers.get('vary'), CACHED_VARY);
            await res.arrayBuffer();

            const refused = lines(logged.mock.calls).filter(
                (e) => e.message === 'gateway.cors_refused',
            );

            assert.equal(refused.length, 0);
        });
    }
}

test('cors: the gateway answers a DFO origin preflight for GET only', async () => {
    const res = await call(`${SPEC}/${CV}`, {
        method: 'OPTIONS',
        headers: {
            origin: 'http://localhost:3000',
            'access-control-request-method': 'GET',
            'access-control-request-headers': 'x-dfo-client',
        },
    });

    assert.equal(res.status, 204);
    assert.equal(res.headers.get('access-control-allow-origin'), 'http://localhost:3000');
    assert.equal(res.headers.get('access-control-allow-methods'), 'GET');
    assert.match(res.headers.get('access-control-allow-headers') ?? '', /\bX-DFO-Client\b/i);
    assert.match(res.headers.get('access-control-allow-headers') ?? '', /\bX-API-Key\b/i);
    assert.equal(res.headers.get('vary'), 'Origin');
});

for (const origin of ['http://localhost:3000', FOREIGN]) {
    test(`selector: a keyless call from ${origin} follows storage and answers the bytes, no-store`, async () => {
        const hops = storageRequests.length;
        const res = await call(`${SPEC}/${CV}/file?format=parquet`, { headers: { origin } });

        assert.equal(res.status, 200);
        assert.equal(res.headers.get('location'), null);
        assert.equal(res.headers.get('cache-control'), 'no-store');
        assert.equal(res.headers.get('cache-tag'), null);
        assert.equal(res.headers.get('access-control-allow-origin'), '*');
        assert.deepEqual(Buffer.from(await res.arrayBuffer()), PARQUET);
        assert.equal(storageRequests.length, hops + 1);
    });
}

for (const [name, rest] of [
    ['a manifest', `${SPEC}/${CV}`],
    ['a latest read', SPEC],
    ['a heads read', HEADS_OF_SPEC],
    ['an operation', 'operations/op_x'],
    ['a derived manifest', `derived/${OPS}/${OCV}`],
    ['a derived file selector', `derived/${OPS}/${OCV}/file?format=parquet`],
] as const) {
    test(`cors: the gateway answers a GET preflight from any origin on ${name}, without key headers`, async () => {
        logged.mock.resetCalls();
        const res = await call(rest, {
            method: 'OPTIONS',
            headers: {
                origin: FOREIGN,
                'access-control-request-method': 'GET',
                'access-control-request-headers': 'accept, if-none-match, x-dfo-client',
            },
        });
        const allowed = res.headers.get('access-control-allow-headers') ?? '';

        assert.equal(res.status, 204);
        assert.equal(res.headers.get('access-control-allow-origin'), '*');
        assert.equal(res.headers.get('access-control-allow-methods'), 'GET');
        assert.equal(res.headers.get('access-control-allow-credentials'), null);

        for (const header of ['Accept', 'If-None-Match', 'X-DFO-Client']) {
            assert.match(allowed, new RegExp(`\\b${header}\\b`, 'i'));
        }

        assert.doesNotMatch(allowed, /Authorization|X-API-Key/i);
        assert.equal(res.headers.get('vary'), 'Origin');
        assert.equal(lines(logged.mock.calls).length, 0);
    });
}

test('cors: a preflight from another origin that asks for a key header is forwarded, gets no CORS headers, and is logged', async () => {
    logged.mock.resetCalls();
    const res = await call(`${SPEC}/${CV}`, {
        method: 'OPTIONS',
        headers: {
            origin: FOREIGN,
            'access-control-request-method': 'GET',
            'access-control-request-headers': 'x-api-key, x-dfo-client',
        },
    });

    assert.notEqual(res.status, 204);
    assert.equal(res.headers.get('access-control-allow-origin'), null);
    await res.body?.cancel();

    const [entry] = lines(logged.mock.calls);

    assert.equal(entry.severity, 'INFO');
    assert.equal(entry.message, 'gateway.cors_refused');
    assert.equal(entry.door, 'snapshot');
    assert.equal(entry.method, 'OPTIONS');
    assert.equal(entry.origin_host, 'example.org');
});

for (const [name, rest, origin, method] of [
    ['a HEAD preflight', `${SPEC}/${CV}`, 'http://localhost:3000', 'HEAD'],
    ['a POST preflight from another origin', `${SPEC}/${CV}`, FOREIGN, 'POST'],
    ['a POST preflight from another origin on an operation', 'operations/op_x', FOREIGN, 'POST'],
] as const) {
    test(`cors: ${name} gets no gateway answer`, async () => {
        const res = await call(rest, {
            method: 'OPTIONS',
            headers: { origin, 'access-control-request-method': method },
        });

        assert.notEqual(res.status, 204);
        assert.equal(res.headers.get('access-control-allow-origin'), null);
        await res.body?.cancel();
    });
}

test('log: a file read is one gateway.delivery line, written when the body ends', async () => {
    logged.mock.resetCalls();
    const res = await call(file('pinned'), {
        headers: {
            origin: 'http://localhost:3000',
            referer: 'http://localhost:3000/prototypes/debt/?token=secret#x',
            'x-dfo-client': 'dfo-ts/0.4.0 (node 24)',
            'user-agent': 'node',
            'sec-fetch-site': 'cross-site',
        },
    });

    assert.equal(logged.mock.callCount(), 0);
    await res.arrayBuffer();
    assert.equal(logged.mock.callCount(), 1);

    const sent = apisRequests.at(-1)!;
    const [entry] = loggedReads();

    // The referer's path, query and fragment, a share token among them, stay out of the line.
    assert.doesNotMatch(JSON.stringify(entry), /prototypes|token|secret/);

    // The trace id is dfo-apis's, though the cached answer drops the header.
    assert.equal(res.headers.get('x-dfo-trace-id'), null);
    assert.match(String(sent['x-dfo-caller']), /^ip:[0-9a-f]{32}$/);
    assert.deepEqual(
        { ...entry, duration_ms: typeof entry.duration_ms },
        {
            severity: 'INFO',
            message: 'gateway.delivery',
            door: 'files',
            trace_id: FILE_TRACE,
            spec_id: SPEC,
            content_version: CV,
            digest: 'pinned',
            caller: sent['x-dfo-caller'],
            caller_source: 'vouched',
            surface: 'api',
            client: 'dfo-ts/0.4.0',
            user_agent: 'node',
            origin_host: 'localhost:3000',
            referer_host: 'localhost:3000',
            served_by: 'gateway',
            status: 200,
            tier: 'pinned',
            bytes: PARQUET.byteLength,
            complete: true,
            duration_ms: 'number',
        },
    );
});

test('log: a manifest read is a snapshot line with the trace id dfo-apis sent', async () => {
    logged.mock.resetCalls();
    const res = await call(`${SPEC}/${CV}`, {
        headers: { 'sec-fetch-site': 'same-origin', 'x-dfo-client': 'not a token' },
    });

    await res.arrayBuffer();

    const [entry] = loggedReads();

    assert.equal(res.headers.get('x-dfo-trace-id'), null);
    assert.equal(entry.door, 'snapshot');
    assert.equal(entry.trace_id, MANIFEST_TRACE);
    assert.equal(entry.spec_id, SPEC);
    assert.equal(entry.content_version, CV);
    assert.equal('digest' in entry, false);
    assert.equal(entry.caller, apisRequests.at(-1)?.['x-dfo-caller']);
    assert.equal(entry.caller_source, 'vouched');
    assert.equal(entry.surface, 'website');
    assert.equal(entry.client, null);
    assert.equal(entry.origin_host, null);
    assert.equal(entry.served_by, 'gateway');
    assert.equal(entry.status, 200);
    assert.equal(entry.bytes, '{"artifacts": []}'.length);
});

test('log: the selector and the manifest are logged by door', async () => {
    logged.mock.resetCalls();

    await (await call(`${SPEC}/${CV}/file?format=csv`)).arrayBuffer();
    await (await call(`${SPEC}/${CV}`)).arrayBuffer();

    assert.deepEqual(
        loggedReads().map((entry) => entry.door),
        ['file_selector', 'snapshot'],
    );
});

const ORIGIN = 'http://localhost:3000';

// A strong and a weak tag, which the gateway relays and matches as dfo-apis sent it.
const ETAGS = ['"x"', 'W/"x"'];

for (const etag of ETAGS) {
    test(`current: a 200 is cached for a minute, varies on the credential headers, is tagged from dfo-apis (${etag})`, async () => {
        const res = await call(`${SPEC}?etag=${encodeURIComponent(etag)}`, {
            headers: { origin: ORIGIN },
        });

        assert.equal(res.status, 200);
        assert.equal(res.headers.get('cache-control'), 'public, max-age=60, s-maxage=60');
        assert.equal(res.headers.get('vary'), CACHED_VARY);
        assert.equal(res.headers.get('cache-tag'), CV);
        assert.equal(res.headers.get('etag'), etag);
        assert.equal(res.headers.get('x-dfo-freshness'), 'pending');
        assert.equal(res.headers.get('x-dfo-content-version'), null);
        assert.equal(res.headers.get('x-dfo-trace-id'), null);
        assert.equal(res.headers.get('access-control-allow-origin'), '*');
        assert.match(res.headers.get('access-control-expose-headers')!, /\bX-DFO-Freshness\b/);
        assert.deepEqual(await res.json(), { artifacts: [] });
    });
}

test('current: a query string still reads as a current read', async () => {
    const res = await call(`${SPEC}?rendering=csv`);

    assert.equal(res.headers.get('cache-control'), 'public, max-age=60, s-maxage=60');
    assert.equal(res.headers.get('cache-tag'), CV);
    await res.body?.cancel();
});

for (const etag of ETAGS) {
    test(`current: If-None-Match reaches dfo-apis and its 304 keeps the 200 headers (${etag})`, async () => {
        const res = await call(`${SPEC}?etag=${encodeURIComponent(etag)}`, {
            headers: { 'if-none-match': etag },
        });

        assert.equal(apisRequests.at(-1)?.['if-none-match'], etag);
        assert.equal(res.status, 304);
        assert.equal(res.headers.get('etag'), etag);
        assert.equal(res.headers.get('cache-control'), 'public, max-age=60, s-maxage=60');
        assert.equal(res.headers.get('vary'), CACHED_VARY);
        assert.equal(res.headers.get('cache-tag'), CV);
        assert.equal(res.headers.get('x-dfo-freshness'), 'pending');
        assert.equal(res.headers.get('x-dfo-content-version'), null);
    });
}

test('current: a dfo-apis that sends no freshness or version yields an untagged answer', async () => {
    logged.mock.resetCalls();
    const res = await call(`${SPEC}?mode=legacy`, { headers: { origin: ORIGIN } });

    assert.equal(res.status, 200);
    assert.equal(res.headers.get('cache-control'), 'public, max-age=60, s-maxage=60');
    assert.equal(res.headers.get('cache-tag'), null);
    assert.equal(res.headers.get('x-dfo-freshness'), null);
    await res.arrayBuffer();
    assert.equal(loggedReads()[0].content_version, null);
});

for (const [name, mode, status] of [
    ['a 202', 'accepted', 202],
    ['a 404', 'missing', 404],
] as const) {
    test(`current: ${name} is no-store and untagged`, async () => {
        const res = await call(`${SPEC}?mode=${mode}`, { headers: { origin: ORIGIN } });

        assert.equal(res.status, status);
        assert.equal(res.headers.get('cache-control'), 'no-store');
        assert.equal(res.headers.get('cache-tag'), null);
        assert.equal(res.headers.get('vary'), null);
        assert.equal(res.headers.get('access-control-allow-origin'), '*');
        await res.arrayBuffer();
    });
}

test('current: the preflight is answered and a foreign origin is answered too', async () => {
    logged.mock.resetCalls();
    const preflight = await call(SPEC, {
        method: 'OPTIONS',
        headers: { origin: ORIGIN, 'access-control-request-method': 'GET' },
    });
    const foreign = await call(SPEC, { headers: { origin: 'https://example.org' } });

    assert.equal(preflight.status, 204);
    assert.equal(foreign.headers.get('access-control-allow-origin'), '*');
    await foreign.arrayBuffer();

    const refused = lines(logged.mock.calls).filter((e) => e.message === 'gateway.cors_refused');

    assert.equal(refused.length, 0);
});

test('log: a current read is a definition line with the content version dfo-apis named', async () => {
    logged.mock.resetCalls();
    await (await call(SPEC, { headers: { 'sec-fetch-site': 'same-origin' } })).arrayBuffer();

    const [entry] = loggedReads();

    assert.equal(entry.door, 'definition');
    assert.equal(entry.trace_id, MANIFEST_TRACE);
    assert.equal(entry.spec_id, SPEC);
    assert.equal(entry.content_version, CV);
    assert.equal('digest' in entry, false);
    assert.equal(entry.served_by, 'gateway');
    assert.equal(entry.status, 200);
});

const HEADS = `heads?spec_id=${SPEC}&spec_id=${OTHER_SPEC}&spec_id=${SPEC}`;

test('heads: a 200 keeps dfo-apis Cache-Control, varies on the credential headers, is open to any origin and drops per-request headers', async () => {
    const res = await call(HEADS, { headers: { origin: ORIGIN } });

    assert.equal(res.status, 200);
    assert.equal(res.headers.get('cache-control'), HEADS_CACHE_CONTROL);
    assert.equal(res.headers.get('vary'), CACHED_VARY);
    assert.equal(res.headers.get('cache-tag'), null);
    assert.equal(res.headers.get('access-control-allow-origin'), '*');
    assert.doesNotMatch(res.headers.get('access-control-expose-headers')!, /Trace|RateLimit/i);
    assert.equal(res.headers.get('x-dfo-trace-id'), null);
    assert.equal(res.headers.get('server-timing'), null);
    assert.deepEqual(await res.json(), {
        heads: [
            { spec_id: SPEC, content_version: CV },
            { spec_id: OTHER_SPEC, content_version: null },
            { spec_id: SPEC, content_version: CV },
        ],
    });
});

for (const origin of [ORIGIN, FOREIGN]) {
    test(`heads: a HEAD from ${origin} is forwarded to dfo-apis's 405 with no CORS or read line`, async () => {
        logged.mock.resetCalls();
        const res = await call(HEADS, { method: 'HEAD', headers: { origin } });

        assert.equal(res.status, 405);
        assert.equal(res.headers.get('access-control-allow-origin'), null);
        await res.body?.cancel();
        assert.equal(loggedReads().length, 0);
    });
}

test('heads: a 400 is no-store and keeps its per-request headers', async () => {
    const res = await call('heads?spec_id=nope', { headers: { origin: ORIGIN } });

    assert.equal(res.status, 400);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.equal(res.headers.get('vary'), null);
    assert.equal(res.headers.get('access-control-allow-origin'), '*');
    assert.equal(res.headers.get('x-dfo-trace-id'), HEADS_TRACE);
    assert.match(res.headers.get('access-control-expose-headers')!, /\bX-DFO-Trace-Id\b/);
    await res.arrayBuffer();
});

test('heads: the preflight is answered and a foreign origin gets any-origin CORS', async () => {
    logged.mock.resetCalls();
    const preflight = await call(HEADS, {
        method: 'OPTIONS',
        headers: { origin: ORIGIN, 'access-control-request-method': 'GET' },
    });
    const foreign = await call(HEADS, { headers: { origin: 'https://example.org' } });

    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers.get('access-control-allow-origin'), ORIGIN);
    assert.equal(preflight.headers.get('vary'), 'Origin');
    assert.equal(foreign.status, 200);
    assert.equal(foreign.headers.get('access-control-allow-origin'), '*');
    assert.equal(foreign.headers.get('vary'), CACHED_VARY);
    await foreign.arrayBuffer();

    const refused = lines(logged.mock.calls).filter((e) => e.message === 'gateway.cors_refused');

    assert.equal(refused.length, 0);
});

test('heads: repeated spec_id parameters reach dfo-apis in order, and the line names them', async () => {
    logged.mock.resetCalls();
    await (await call(HEADS)).arrayBuffer();

    assert.equal(headsQueries.at(-1), `?spec_id=${SPEC}&spec_id=${OTHER_SPEC}&spec_id=${SPEC}`);

    const [entry] = loggedReads();

    assert.equal(entry.door, 'heads');
    assert.equal(entry.trace_id, HEADS_TRACE);
    assert.equal(entry.spec_id, null);
    assert.deepEqual(entry.spec_ids, [SPEC, OTHER_SPEC, SPEC]);
    assert.equal(entry.content_version, null);
    assert.equal(entry.status, 200);
    assert.equal(entry.served_by, 'gateway');
});

for (const [name, rest, origin] of [
    ['heads', HEADS, ORIGIN],
    ['heads from another origin', HEADS, FOREIGN],
    ['a build from another origin', `${SPEC}/versions`, FOREIGN],
    ['an operation from another origin', 'operations/op_x', FOREIGN],
] as const) {
    test(`post: ${name} is forwarded with no read handling or CORS`, async () => {
        logged.mock.resetCalls();
        const res = await call(rest, { method: 'POST', headers: { origin } });

        assert.equal(res.headers.get('cache-control'), OTHER_CACHE_CONTROL);
        assert.equal(res.headers.get('vary'), CACHED_VARY);
        assert.equal(res.headers.get('access-control-allow-origin'), null);
        await res.arrayBuffer();
        assert.equal(loggedReads().length, 0);
    });
}

// An access check that takes any `dfo_` key as a valid one and counts it.
const acceptKeys = (): (() => void) => {
    const original = { ...accessDeps };
    const verdict = { allowed: true, limit: 600, remaining: 599, reset: 60 };

    accessDeps.tagValid = () => true;
    accessDeps.verifier = {
        cacheSize: () => 0,
        cachedValid: async () => ({
            kind: 'valid',
            keyId: 'key-1',
            accountId: 'acct-1',
            rateLimit: null,
            accountDailyLimit: null,
            dailyLimit: null,
            expiresAt: null,
        }),
        verify: async () => ({ kind: 'invalid' }),
    };
    accessDeps.hitAccount = async () => verdict;
    accessDeps.hitDaily = async () => verdict;

    return () => Object.assign(accessDeps, original);
};

const KEY = `dfo_k_${'k'.repeat(32)}`;

for (const [name, rest, headers, status, origin] of [
    ['a manifest read with X-API-Key', `${SPEC}/${CV}`, { 'x-api-key': KEY }, 200, ORIGIN],
    [
        'a manifest revalidation with a bearer key',
        `${SPEC}/${CV}`,
        { authorization: `Bearer ${KEY}`, 'if-none-match': MANIFEST_ETAG },
        304,
        ORIGIN,
    ],
    ['a pinned file read with X-API-Key', file('pinned'), { 'x-api-key': KEY }, 200, ORIGIN],
    ['a heads read with X-API-Key', HEADS, { 'x-api-key': KEY }, 200, ORIGIN],
    [
        'a selector read with X-API-Key, left to the redirect',
        `${SPEC}/${CV}/file?format=csv`,
        { 'x-api-key': KEY },
        302,
        ORIGIN,
    ],
    ['an operation poll with X-API-Key', 'operations/op_x', { 'x-api-key': KEY }, 200, ORIGIN],
    [
        'a latest read with a bearer key from another origin',
        SPEC,
        { authorization: `Bearer ${KEY}` },
        200,
        FOREIGN,
    ],
    [
        'a pinned file read with X-API-Key from another origin',
        file('pinned'),
        { 'x-api-key': KEY },
        200,
        FOREIGN,
    ],
    [
        'an operation poll with X-API-Key from another origin',
        'operations/op_x',
        { 'x-api-key': KEY },
        200,
        FOREIGN,
    ],
] as const) {
    test(`keyed: ${name} is private, no-store, untagged and keeps its rate headers`, async () => {
        const restore = acceptKeys();

        try {
            logged.mock.resetCalls();
            const res = await call(rest, {
                headers: { origin, ...headers },
                surface: 'datasets',
            });
            const cacheControl = directives(res.headers.get('cache-control'));
            const refused = lines(logged.mock.calls).filter(
                (e) => e.message === 'gateway.cors_refused',
            );

            assert.equal(res.status, status);
            assert.ok(cacheControl.has('private') && cacheControl.has('no-store'));
            assert.ok(!cacheControl.has('public') && !cacheControl.has('max-age'));
            assert.equal(res.headers.get('cache-tag'), null);
            assert.equal(res.headers.get('x-ratelimit-limit'), '600');
            assert.match(res.headers.get('vary') ?? '', /\bOrigin\b/);

            // A keyed call is CORS-open to a DFO origin only, and any other is logged.
            if (origin === ORIGIN) {
                assert.equal(res.headers.get('access-control-allow-origin'), ORIGIN);
                assert.match(
                    res.headers.get('access-control-expose-headers')!,
                    /\bX-RateLimit-Remaining\b/,
                );
                assert.equal(refused.length, 0);
            } else {
                assert.equal(res.headers.get('access-control-allow-origin'), null);
                assert.equal(res.headers.get('access-control-expose-headers'), null);
                assert.deepEqual(
                    refused.map((e) => [e.method, e.origin_host]),
                    [['GET', 'example.org']],
                );
            }

            await res.body?.cancel();
        } finally {
            restore();
        }
    });
}

test("keyed: any Authorization value, such as the preview's Basic auth, makes a read private", async () => {
    const res = await call(`${SPEC}/${CV}`, { headers: { authorization: 'Basic dXNlcjpwYXNz' } });
    const cacheControl = directives(res.headers.get('cache-control'));

    assert.equal(res.status, 200);
    assert.ok(cacheControl.has('private') && cacheControl.has('no-store'));
    await res.body?.cancel();
});
