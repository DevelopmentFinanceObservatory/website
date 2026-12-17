/**
 * `requestVersionFile` (versionRequest.ts), the download path while
 * V2_VERSIONS_ENABLED is on, driven through the site's own `/v2/*` gateway
 * against a mock dfo-apis: the version request (route 8) with `Prefer: wait`,
 * its 202 and the job read (route 12) to success, the version's facts
 * (route 10), and the file href (route 11) answering 302 to storage. A version
 * the request finds stored answers its facts at once, and a refusal or a
 * failed job throws the problem's code.
 */
import '../../test/serverModules.ts';

import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer, type IncomingHttpHeaders } from 'node:http';
import type { AddressInfo } from 'node:net';
import test from 'node:test';

process.env.CALLER_HMAC_KEY = 'test-hmac-key';
process.env.TRUSTED_PROXY_HOPS = '0';

const { accessDeps } = await import('../../proxy/forward.ts');
const { NextRequest } = await import('next/server.js');
const V2 = await import('../../../app/v2/[[...path]]/route.ts');
const V2_LINK = await import('../../../app/api/v2-link/[...path]/route.ts');
const { fileFor, fileReady, requestVersionFile } = await import('../versionRequest.ts');

const SPEC = 'spec_0123456789abcdef0123456789abcdef';
const CV = 'cv_0123456789abcdef0123456789abcdef';
const JOB = 'job_01J0000000000000000000000A';
const VERSION = `/v2/datasets/${SPEC}/versions/${CV}`;
const STORAGE = 'https://storage.test/bucket/version.csv?sig=1';

const files = (state?: 'stored' | 'pending') => ({
    csv: { href: `${VERSION}/data?format=csv`, bytes: 42, ...(state ? { state } : {}) },
    parquet: { href: `${VERSION}/data?format=parquet`, bytes: 21 },
});

// The mock dfo-apis. `mode` picks route 8's answer; the job reads answer
// running once, then the outcome `jobOutcome` names.
let mode: 'build' | 'stored' | 'refused' = 'build';
let jobOutcome: 'succeeded' | 'failed' = 'succeeded';
let jobReads = 0;
// The files a stored version's facts list (route 8's 200).
let storedFiles: Record<string, unknown> = files('stored');
// The files a built version's facts list (route 10, after a job).
let builtFiles: Record<string, unknown> = files();
// Where the csv link (route 11) redirects, and what the parquet link answers.
let csvLocation = STORAGE;
let parquetLink: { status: number; body: unknown } = { status: 404, body: {} };
const seen: { method: string; url: string; headers: IncomingHttpHeaders; body: string }[] = [];

const upstream = createServer((req, res) => {
    let body = '';

    req.on('data', (chunk: Buffer) => (body += chunk.toString()));
    req.on('end', () => {
        seen.push({ method: req.method ?? '', url: req.url ?? '', headers: req.headers, body });

        const json = (status: number, value: unknown, headers: Record<string, string> = {}) =>
            res
                .writeHead(status, { 'content-type': 'application/json', ...headers })
                .end(JSON.stringify(value));

        if (req.method === 'POST' && req.url === `/v2/datasets/${SPEC}/versions`) {
            if (mode === 'refused') {
                return json(422, { code: 'too_many_rows', detail: 'Too many rows.' });
            }

            if (mode === 'stored') {
                return json(
                    200,
                    { id: CV, dataset: SPEC, files: storedFiles },
                    { 'content-location': VERSION },
                );
            }

            return json(
                202,
                { id: JOB, status: 'queued', dataset: SPEC },
                { location: `/v2/jobs/${JOB}`, 'retry-after': '3' },
            );
        }

        if (req.url === `/v2/jobs/${JOB}`) {
            jobReads += 1;

            if (jobReads === 1) {
                return json(200, {
                    id: JOB,
                    status: 'running',
                    progress: { rows_written: 10, rows_estimated: 40 },
                });
            }

            return jobOutcome === 'succeeded'
                ? json(200, {
                      id: JOB,
                      status: 'succeeded',
                      result: { version: CV, href: VERSION },
                  })
                : json(200, {
                      id: JOB,
                      status: 'failed',
                      problem: { status: 422, code: 'population_empty', detail: 'No rows.' },
                  });
        }

        if (req.url === VERSION) {
            return json(200, { id: CV, dataset: SPEC, files: builtFiles });
        }

        // An xlsx still being written after the build.
        if (req.url === `${VERSION}/data?format=xlsx`) {
            return json(
                503,
                { code: 'service_unavailable', cause: 'file_pending' },
                { 'retry-after': '9' },
            );
        }

        if (req.url === `${VERSION}/data?format=csv`) {
            return res
                .writeHead(302, {
                    location: csvLocation,
                    'cache-control': 'no-store',
                    'access-control-allow-origin': '*',
                })
                .end();
        }

        // The parquet link answers as `parquetLink` says.
        if (req.url === `${VERSION}/data?format=parquet`) {
            return json(parquetLink.status, parquetLink.body);
        }

        return json(404, { code: 'not_found' });
    });
});

upstream.listen(0, '127.0.0.1');
await once(upstream, 'listening');
test.after(() => {
    upstream.closeAllConnections();
    upstream.close();
});

process.env.SEARCH_API_BASE = `http://127.0.0.1:${(upstream.address() as AddressInfo).port}`;
process.env.V2_VERSIONS_ENABLED = 'true';

accessDeps.visitorLimits = () => false;
accessDeps.admit = async () => ({
    refusedBy: null,
    verdicts: { minute: { allowed: true, limit: 300, remaining: 299, reset: 30 } },
});
accessDeps.hitAddress = async () => ({ allowed: true, limit: 300, remaining: 299, reset: 30 });

// The browser's fetch of a same-origin path, answered by the site's gateway
// or, for a file link read, by /api/v2-link.
const throughGateway = async (url: string, init: RequestInit = {}): Promise<Response> => {
    const { pathname } = new URL(url, 'http://site.test');
    const method = (init.method ?? 'GET') as 'GET' | 'POST';

    if (pathname.startsWith('/api/v2-link/')) {
        return V2_LINK.GET(
            new NextRequest(new URL(url, 'http://site.test'), {
                headers: { 'x-forwarded-for': '203.0.113.7' },
            }),
            { params: Promise.resolve({ path: pathname.split('/').slice(3) }) },
        );
    }

    return V2[method](
        new NextRequest(new URL(url, 'http://site.test'), {
            method,
            headers: { 'x-forwarded-for': '203.0.113.7', ...(init.headers as object) },
            body: init.body as string | undefined,
        }),
        { params: Promise.resolve({ path: pathname.split('/').slice(2) }) },
    );
};

const fresh = () => {
    seen.length = 0;
    jobReads = 0;
    mode = 'build';
    jobOutcome = 'succeeded';
    storedFiles = files('stored');
    builtFiles = files();
    csvLocation = STORAGE;
    parquetLink = { status: 404, body: { code: 'not_found', detail: 'No such version.' } };
};

const noSleep = async () => {};

test('a download requests the version, follows its job to the facts, and opens the storage URL its link answered', async () => {
    fresh();

    const progress: unknown[] = [];
    const download = await requestVersionFile(
        SPEC,
        { format: 'csv', bundle: false },
        {
            fetchImpl: throughGateway,
            sleep: noSleep,
            onProgress: (next) => progress.push(next),
        },
    );

    assert.deepEqual(download, {
        version: CV,
        dataset: SPEC,
        name: 'csv',
        file: { href: `${VERSION}/data?format=csv`, bytes: 42 },
        // The storage URL route 11 answered, so the browser opens it and the
        // link is read once.
        open: STORAGE,
        // The facts list no CSV digest, so the version has nothing to keep it by.
        keep: null,
    });
    assert.deepEqual(
        seen.map(({ method, url }) => [method, url]),
        [
            ['POST', `/v2/datasets/${SPEC}/versions`],
            ['GET', `/v2/jobs/${JOB}`],
            ['GET', `/v2/jobs/${JOB}`],
            ['GET', VERSION],
            // The link, read once through /api/v2-link, since route 10's
            // facts cannot say a file is still being written.
            ['GET', `${VERSION}/data?format=csv`],
        ],
    );
    assert.equal(seen[0]!.body, '{}');
    assert.equal(seen[0]!.headers['content-type'], 'application/json');
    assert.equal(seen[0]!.headers['prefer'], 'wait=25');
    assert.equal(seen[1]!.headers['prefer'], 'wait=25');
    assert.deepEqual(progress, [{ rows_written: 10, estimate_rows: 40 }]);
});

test('a stored version opens its file link, which the gateway relays as the 302 to storage', async () => {
    fresh();
    mode = 'stored';

    const download = await requestVersionFile(
        SPEC,
        { format: 'csv', bundle: false },
        { fetchImpl: throughGateway, sleep: noSleep },
    );

    assert.equal(download.open, `${VERSION}/data?format=csv`);

    const file = await throughGateway(download.open);

    assert.equal(file.status, 302);
    assert.equal(file.headers.get('location'), STORAGE);
    assert.equal(file.headers.get('cache-control'), 'no-store');
});

test('a stored version answers its facts at once, with no job read', async () => {
    fresh();
    mode = 'stored';

    const download = await requestVersionFile(
        SPEC,
        { format: 'parquet', bundle: false },
        { fetchImpl: throughGateway, sleep: noSleep },
    );

    assert.equal(download.file.href, `${VERSION}/data?format=parquet`);
    assert.deepEqual(
        seen.map(({ url }) => url),
        [`/v2/datasets/${SPEC}/versions`],
    );
});

test('a bundle download names the CSV digest the pin door keeps its version by', async () => {
    fresh();
    mode = 'stored';
    storedFiles = {
        ...files('stored'),
        csv: { ...files('stored').csv, sha256: 'c5'.repeat(32) },
        bundle: { href: `${VERSION}/data?format=csv&bundle=true`, sha256: 'b0'.repeat(32) },
    };

    const download = await requestVersionFile(
        SPEC,
        { format: 'csv', bundle: true },
        { fetchImpl: throughGateway, sleep: noSleep },
    );

    assert.equal(download.name, 'bundle');
    assert.equal(download.keep, `sha256:${'c5'.repeat(32)}`);
});

test('a refused version request and a failed job throw the problem code', async () => {
    fresh();
    mode = 'refused';

    await assert.rejects(
        requestVersionFile(SPEC, { format: 'csv', bundle: false }, { fetchImpl: throughGateway }),
        { code: 'too_many_rows', status: 422, message: 'Too many rows.' },
    );

    fresh();
    jobOutcome = 'failed';

    await assert.rejects(
        requestVersionFile(
            SPEC,
            { format: 'csv', bundle: false },
            { fetchImpl: throughGateway, sleep: noSleep },
        ),
        { code: 'population_empty', status: 422 },
    );
});

test('fileFor names the bundle only for CSV with the bundle chosen, else the chosen format', () => {
    const all = {
        files: {
            ...files(),
            xlsx: { href: `${VERSION}/data?format=xlsx` },
            bundle: { href: `${VERSION}/data?format=bundle` },
        },
    };
    const rows = [
        { choice: { format: 'csv', bundle: true }, name: 'bundle' },
        { choice: { format: 'csv', bundle: false }, name: 'csv' },
        { choice: { format: 'xlsx', bundle: true }, name: 'xlsx' },
        { choice: { format: 'parquet', bundle: true }, name: 'parquet' },
    ];

    for (const { choice, name } of rows) {
        const found = fileFor(choice, all);

        assert.equal(found.kind, 'ready', name);
        assert.equal(found.name, name);
        assert.equal(found.kind === 'ready' && found.file.href, `${VERSION}/data?format=${name}`);
    }
});

test('fileFor by digest finds the file captured under it, and nothing else', () => {
    const facts = {
        files: {
            csv: { href: `${VERSION}/data?format=csv`, sha256: 'aa' },
            bundle: { href: `${VERSION}/data?format=bundle`, sha256: 'bb' },
        },
    };

    assert.deepEqual(fileFor({ digest: 'sha256:aa' }, facts), {
        kind: 'ready',
        name: 'csv',
        file: facts.files.csv,
    });
    assert.deepEqual(fileFor({ digest: 'sha256:cc' }, facts), {
        kind: 'absent',
        name: 'sha256:cc',
    });
    // Route 10 always links a written file, so a linkless one is absent.
    const linkless = { files: { csv: { sha256: 'aa' } } } as unknown as Parameters<
        typeof fileFor
    >[1];

    assert.deepEqual(fileFor({ digest: 'sha256:aa' }, linkless), {
        kind: 'absent',
        name: 'csv',
    });
});

test('fileReady opens a linked file not marked pending, and no other', () => {
    for (const [file, ready] of [
        [{ href: 'h' }, true],
        [{ href: 'h', state: 'stored' }, true],
        [{ href: 'h', state: 'pending' }, false],
        [{ href: '', state: 'stored' }, false],
    ] as const) {
        assert.equal(fileReady(file), ready, JSON.stringify(file));
    }
});

test('fileFor answers pending for a listed file not written, and absent for an unlisted one', () => {
    const pendingBundle = {
        files: {
            ...files(),
            bundle: {
                href: `${VERSION}/data?format=bundle`,
                state: 'pending' as const,
                ready_in: 12,
            },
        },
    };

    assert.deepEqual(fileFor({ format: 'csv', bundle: true }, pendingBundle), {
        kind: 'pending',
        name: 'bundle',
        retryAfter: '12',
    });
    assert.deepEqual(fileFor({ format: 'csv', bundle: false }, { files: files('pending') }), {
        kind: 'pending',
        name: 'csv',
        retryAfter: '30',
    });
    assert.deepEqual(fileFor({ format: 'csv', bundle: true }, { files: files() }), {
        kind: 'absent',
        name: 'bundle',
    });
    assert.deepEqual(fileFor({ format: 'xlsx', bundle: false }, { files: files() }), {
        kind: 'absent',
        name: 'xlsx',
    });
});

test('a download of Excel with the bundle ticked serves the Excel file, named xlsx', async () => {
    fresh();
    mode = 'stored';
    storedFiles = { ...files('stored'), xlsx: { href: `${VERSION}/data?format=xlsx` } };

    const download = await requestVersionFile(
        SPEC,
        { format: 'xlsx', bundle: true },
        { fetchImpl: throughGateway, sleep: noSleep },
    );

    assert.equal(download.name, 'xlsx');
    assert.equal(download.file.href, `${VERSION}/data?format=xlsx`);
});

test('a format the version does not list refuses 422 format_unavailable, with no wait; a pending one 503', async () => {
    fresh();
    mode = 'stored';

    await assert.rejects(
        requestVersionFile(
            SPEC,
            { format: 'xlsx', bundle: false },
            { fetchImpl: throughGateway, sleep: noSleep },
        ),
        (error: Record<string, unknown>) =>
            error.status === 422 && error.code === 'format_unavailable' && !('retryAfter' in error),
    );

    // An unlisted bundle names the switch that drops it.
    fresh();
    mode = 'stored';

    await assert.rejects(
        requestVersionFile(
            SPEC,
            { format: 'csv', bundle: true },
            { fetchImpl: throughGateway, sleep: noSleep },
        ),
        { status: 422, code: 'format_unavailable', message: /Untick README/ },
    );

    fresh();
    mode = 'stored';
    storedFiles = files('pending');

    await assert.rejects(
        requestVersionFile(
            SPEC,
            { format: 'csv', bundle: false },
            { fetchImpl: throughGateway, sleep: noSleep },
        ),
        { status: 503, code: 'file_pending', retryAfter: '30' },
    );
});

// A job read that never answers until its signal aborts, as a stalled
// gateway would; the version request before it answers 202 at once.
const stalledJobRead =
    (signals: AbortSignal[]) =>
    async (url: string, init: RequestInit = {}) => {
        if (url.endsWith('/versions')) {
            return Response.json(
                { id: JOB, status: 'queued' },
                { status: 202, headers: { location: `/v2/jobs/${JOB}` } },
            );
        }

        signals.push(init.signal!);

        return new Promise<Response>((_, reject) =>
            init.signal!.addEventListener('abort', () => reject(init.signal!.reason)),
        );
    };

test('a job read that outlasts the deadline is aborted and refused job_deadline', async () => {
    const signals: AbortSignal[] = [];

    await assert.rejects(
        requestVersionFile(
            SPEC,
            { format: 'csv', bundle: false },
            { fetchImpl: stalledJobRead(signals), sleep: noSleep, deadlineMs: 20 },
        ),
        { status: 504, code: 'job_deadline' },
    );
    assert.equal(signals.length, 1);
    assert.equal(signals[0]!.aborted, true);
});

test('a job read that answers succeeded past the deadline is refused job_deadline', async () => {
    let clock = 0;
    const reads: string[] = [];
    const lateSuccess = async (url: string): Promise<Response> => {
        reads.push(url);

        if (url.endsWith('/versions')) {
            return Response.json(
                { id: JOB, status: 'queued' },
                { status: 202, headers: { location: `/v2/jobs/${JOB}` } },
            );
        }

        // The read takes longer than the whole deadline.
        clock += 2_000;

        return Response.json({
            id: JOB,
            status: 'succeeded',
            result: { version: CV, href: VERSION },
        });
    };

    await assert.rejects(
        requestVersionFile(
            SPEC,
            { format: 'csv', bundle: false },
            { fetchImpl: lateSuccess, sleep: noSleep, now: () => clock, deadlineMs: 1_000 },
        ),
        { status: 504, code: 'job_deadline' },
    );
    // The facts are never read.
    assert.deepEqual(reads, [`/v2/datasets/${SPEC}/versions`, `/v2/jobs/${JOB}`]);
});

test("the caller's abort of a job read stays an abort, not job_deadline", async () => {
    const signals: AbortSignal[] = [];
    const caller = new AbortController();
    const pending = requestVersionFile(
        SPEC,
        { format: 'csv', bundle: false },
        { fetchImpl: stalledJobRead(signals), sleep: noSleep, signal: caller.signal },
    );

    await new Promise((resolve) => setTimeout(resolve, 5));
    caller.abort();

    await assert.rejects(pending, { name: 'AbortError' });
});

test('after a job, a file its link says is still being written refuses 503 file_pending, and nothing opens', async () => {
    fresh();
    builtFiles = { ...files(), xlsx: { href: `${VERSION}/data?format=xlsx` } };

    await assert.rejects(
        requestVersionFile(
            SPEC,
            { format: 'xlsx', bundle: false },
            { fetchImpl: throughGateway, sleep: noSleep },
        ),
        { status: 503, code: 'file_pending', retryAfter: '9' },
    );
    assert.equal(seen.at(-1)!.url, `${VERSION}/data?format=xlsx`);
});

test('a share capture reads the facts after a job and never reads the link', async () => {
    fresh();

    const download = await requestVersionFile(
        SPEC,
        { format: 'csv', bundle: false },
        { fetchImpl: throughGateway, sleep: noSleep, opensFile: false },
    );

    assert.equal(download.name, 'csv');
    assert.equal(seen.at(-1)!.url, VERSION);
});

test('after a job, a link refusal other than file_pending goes through as the API gave it', async () => {
    const rows = [
        {
            link: { status: 404, body: { code: 'not_found', detail: 'No such version.' } },
            refused: { status: 404, code: 'not_found', message: 'No such version.' },
        },
        {
            link: { status: 503, body: { code: 'service_unavailable', detail: 'Busy.' } },
            refused: { status: 503, code: 'service_unavailable', message: 'Busy.' },
        },
    ];

    for (const { link, refused } of rows) {
        fresh();
        parquetLink = link;

        await assert.rejects(
            requestVersionFile(
                SPEC,
                { format: 'parquet', bundle: false },
                { fetchImpl: throughGateway, sleep: noSleep },
            ),
            (error: Record<string, unknown>) =>
                error.status === refused.status &&
                error.code === refused.code &&
                error.message === refused.message &&
                !('retryAfter' in error),
        );
    }
});

test('after a job, a Location that is neither https nor a /v2 path is refused 502, and opens nothing', async (t) => {
    const logged = t.mock.method(console, 'error', () => {});

    for (const location of [
        'javascript:alert(1)',
        '//other.test/x',
        'http://storage.test/bucket/version.csv',
        '/elsewhere/x',
    ]) {
        fresh();
        csvLocation = location;

        await assert.rejects(
            requestVersionFile(
                SPEC,
                { format: 'csv', bundle: false },
                { fetchImpl: throughGateway, sleep: noSleep },
            ),
            { status: 502 },
            location,
        );
    }

    assert.equal(logged.mock.callCount(), 4);

    // A moved version's /v2 path opens on the site.
    fresh();
    csvLocation = `/v2/datasets/${SPEC}/versions/${CV}/data?format=csv`;

    const moved = await requestVersionFile(
        SPEC,
        { format: 'csv', bundle: false },
        { fetchImpl: throughGateway, sleep: noSleep },
    );

    assert.equal(moved.open, csvLocation);
});

test('/api/v2-link answers its JSON without the API CORS headers, and takes only one file format', async () => {
    fresh();

    const link = await throughGateway(`/api/v2-link${VERSION.slice('/v2'.length)}/data?format=csv`);

    assert.deepEqual(await link.json(), { location: STORAGE });
    assert.equal(link.headers.get('access-control-allow-origin'), null);
    assert.equal(link.headers.get('cache-control'), 'no-store');

    for (const query of ['?format=json', '?format=csv&page_size=10', '?page_token=a']) {
        fresh();

        const refused = await throughGateway(
            `/api/v2-link${VERSION.slice('/v2'.length)}/data${query}`,
        );

        assert.equal(refused.status, 400, query);
        assert.equal(seen.length, 0, query);
    }
});

test("with a remote API base, the link is read on the page's own origin", async () => {
    fresh();

    const urls: string[] = [];
    const download = await requestVersionFile(
        SPEC,
        { format: 'csv', bundle: false },
        {
            base: 'https://engine.test',
            fetchImpl: (url, init) => {
                urls.push(url);

                return throughGateway(url, init);
            },
            sleep: noSleep,
        },
    );

    assert.equal(download.open, STORAGE);
    assert.deepEqual(urls, [
        `https://engine.test/v2/datasets/${SPEC}/versions`,
        `https://engine.test/v2/jobs/${JOB}`,
        `https://engine.test/v2/jobs/${JOB}`,
        `https://engine.test${VERSION}`,
        `/api/v2-link${VERSION.slice('/v2'.length)}/data?format=csv`,
    ]);
});

test('/api/v2-link answers 404 for a path that is not a file link, and forwards nothing', async () => {
    fresh();

    const response = await throughGateway(`/api/v2-link/datasets/${SPEC}/versions`);

    assert.equal(response.status, 404);
    assert.equal(seen.length, 0);
});
