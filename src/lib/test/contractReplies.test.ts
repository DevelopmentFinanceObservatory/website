/**
 * The reply check (contractReplies.ts): a reply to a contract path is held to its operation and
 * status where `apisCall` receives it, whatever built it, and an exempt reply names its reason.
 * The `test` script's setup module installs the check, so this file fails without
 * `--import ./src/lib/test/replyCheck.ts`.
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { apisCall } from '../apis/call.ts';
import { createApisFetch } from '../apisAuth.ts';
import { METADATA_IDENTITY_URL } from '../googleIdToken.ts';
import { retryingFetch } from '../search/datasetsFetch.ts';
import { check, contractExempt, drainViolations, inScope } from './contractReplies.ts';

// These tests read what `enforce` holds, whatever mode the run is in.
process.env.DFO_V2_REPLY_CHECK = 'enforce';
delete process.env.DFO_V2_REPLY_AUDIT;

const ID = 'comp_00000000000000000000000001';
const PATH = `/v2/components/${ID}`;
const PROBLEM = {
    type: 'https://docs.developmentfinance.org/codes/not_found',
    status: 404,
    code: 'not_found',
    action: 'fix',
};
const problemHeaders = new Headers({
    'content-type': 'application/problem+json',
    'cache-control': 'no-store',
});

const kinds = (status: number, headers: Headers, body: unknown) =>
    check('GET', PATH, status, headers, JSON.stringify(body)).map(({ kind }) => kind);

test('a reply is held to its operation, status, media type and body', () => {
    assert.deepEqual(kinds(404, problemHeaders, PROBLEM), []);
    // The Problem the contract declares carries `action`.
    assert.deepEqual(kinds(404, problemHeaders, { ...PROBLEM, action: undefined }), [
        'body_schema',
    ]);
    // A status the operation names only through `default` is undeclared.
    assert.deepEqual(kinds(418, problemHeaders, { ...PROBLEM, status: 418 }), [
        'undeclared_status',
    ]);
    assert.deepEqual(kinds(299, problemHeaders, PROBLEM), ['undeclared_status']);
    // A problem's code is one its operation raises, and its status is the reply's.
    assert.deepEqual(kinds(404, problemHeaders, { ...PROBLEM, code: 'too_many_rows' }), [
        'problem_code',
    ]);
    assert.deepEqual(kinds(404, problemHeaders, { ...PROBLEM, status: 410 }), ['problem_status']);
    // A route that declares a body sends one, except to a HEAD.
    assert.deepEqual(
        check('GET', PATH, 404, new Headers({ 'cache-control': 'no-store' }), '').map(
            ({ kind }) => kind,
        ),
        ['empty_body'],
    );
    assert.deepEqual(
        check('HEAD', PATH, 404, new Headers({ 'cache-control': 'no-store' }), ''),
        [],
    );
    assert.deepEqual(
        check('GET', PATH, 404, problemHeaders, '').map(({ kind }) => kind),
        ['empty_body'],
    );
    // A header the site reads is present wherever the operation declares it.
    assert.deepEqual(
        kinds(404, new Headers({ 'content-type': 'application/problem+json' }), PROBLEM),
        ['missing_header'],
    );
    // The contract does not mark Vary required, and the site passes it on.
    assert.deepEqual(
        check(
            'GET',
            '/v/cv_0123456789abcdef0123456789abcdef',
            303,
            new Headers({
                'cache-control': 'public, max-age=0, must-revalidate, s-maxage=60',
                location: '/',
            }),
            '',
        ).map(({ kind, detail }) => [kind, detail]),
        [['missing_header', 'Vary']],
    );
    assert.deepEqual(
        kinds(
            404,
            new Headers({ 'content-type': 'text/html', 'cache-control': 'no-store' }),
            PROBLEM,
        ),
        ['content_type'],
    );
    assert.deepEqual(
        check('GET', PATH, 404, problemHeaders, '{').map(({ kind }) => kind),
        ['body_not_json'],
    );
    assert.equal(check('GET', PATH, 404, problemHeaders, '{')[0]?.operation, 'getComponent');
});

test('the scope is the contract paths, and /v2 and /internal/presentation besides', () => {
    assert.ok(inScope(PATH));
    assert.ok(inScope('/v/cv_a'));
    assert.ok(inScope('/internal/graph/nodes'));
    assert.ok(inScope('/v2/nothing'));
    assert.ok(!inScope('/internal/components/delete-account'));
    assert.ok(!inScope('/api/presentation/components/cmp_1'));
    // A misspelt route is a violation even where the double answers it 404, as a fallback does.
    for (const status of [200, 404, 405]) {
        assert.deepEqual(
            check('GET', '/v2/nothing', status, new Headers(), '').map(({ kind }) => kind),
            ['undeclared_path'],
        );
    }
    assert.deepEqual(check('GET', '/api/x', 200, new Headers(), 'ok'), []);
});

const URL_OF_PATH = `https://apis.test${PATH}`;
const BROKEN = { code: 'not_found' };
const BROKEN_KINDS = ['body_schema', 'body_schema', 'body_schema', 'problem_status'];
type Double<T = Response> = (url: string) => Promise<T>;
const drained = () => drainViolations().map(({ kind }) => kind);

test('a broken reply rejects the call that receives it, however its double is built', async () => {
    const curried =
        (body: unknown): Double =>
        async () =>
            Response.json(body, { status: 404, headers: problemHeaders });

    assert.equal((await apisCall(curried(PROBLEM), URL_OF_PATH)).status, 404);
    await assert.rejects(apisCall(curried(BROKEN), URL_OF_PATH), /breaks the v2 contract/);
    assert.deepEqual(drained(), BROKEN_KINDS);

    // A double that is no Response cannot be checked, so it is refused.
    const bare: Double<object> = async () => ({ ok: true, status: 200 });

    await assert.rejects(apisCall(bare, PATH));
    assert.deepEqual(drained(), ['not_a_response']);

    const exempt: Double = async () =>
        contractExempt(Response.json(BROKEN, { status: 404 }), 'a v1 refusal');

    assert.equal((await apisCall(exempt, URL_OF_PATH)).status, 404);
    assert.throws(() => contractExempt(new Response(), ' '), /names its reason/);
    assert.deepEqual(drained(), []);
});

test('a server double is checked at the client, which gets its reply before the body is read', async (t) => {
    let finish = () => {};
    const server = createServer((req, res) => {
        const query = new URL(req.url ?? '/', 'http://x').search;

        if (query === '?exempt') contractExempt(res, 'a deliberate break');
        if (query === '?stream') {
            res.writeHead(200, {
                'content-type': 'text/event-stream',
                'cache-control': 'no-store',
            });
            res.write('data: 1\n\n');
            finish = () => void res.end();

            return;
        }

        res.writeHead(404, Object.fromEntries(problemHeaders));
        res.write(JSON.stringify(BROKEN).slice(0, 5));
        finish = () => void res.end(JSON.stringify(BROKEN).slice(5));
    }).listen(0, '127.0.0.1');

    t.after(() => {
        server.closeAllConnections();
        server.close();
    });
    await once(server, 'listening');

    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const reply = await apisCall(fetch, `${base}${PATH}`);

    assert.deepEqual(drained(), []);
    finish();
    assert.deepEqual(await reply.json(), BROKEN);
    await new Promise(setImmediate);
    assert.deepEqual(drained(), BROKEN_KINDS);

    const exempt = await apisCall(fetch, `${base}${PATH}?exempt`);

    finish();
    assert.deepEqual(await exempt.json(), BROKEN);
    await new Promise(setImmediate);
    assert.deepEqual(drained(), []);

    // An event stream's body is the caller's alone.
    const stream = await apisCall(fetch, `${base}/v2/search/resolve?stream`, { method: 'POST' });
    const reader = stream.body!.getReader();

    assert.equal(new TextDecoder().decode((await reader.read()).value), 'data: 1\n\n');
    finish();
    assert.equal((await reader.read()).done, true);
    assert.deepEqual(drained(), []);
});

test('a broken attempt a retry passes, and a broken redirect hop, reject the call', async () => {
    let attempts = 0;
    const retried = retryingFetch({
        sleep: async () => {},
        fetchImpl: async () => {
            attempts++;

            return Response.json({ code: 'service_unavailable', retryable: true }, { status: 503 });
        },
    });

    await assert.rejects(retried(URL_OF_PATH), /breaks the v2 contract/);
    assert.equal(attempts, 1);
    assert.ok(drained().includes('missing_header'));

    const drawing = (id: string) =>
        `https://apis.test/internal/presentation/components/${id}/drawing?revision=1`;
    const token = `x.${btoa(JSON.stringify({ exp: Date.now() / 1000 + 3600 }))}.x`;
    const cloudRun = { K_SERVICE: 'site', SEARCH_API_BASE: 'https://apis.test' };
    const local = { SEARCH_API_BASE: 'https://apis.test', LIVE_REFRESH_PRINCIPAL: 'refresh' };

    for (const [env, proof] of [
        [local, 'firstParty'],
        [cloudRun, undefined],
    ] as const) {
        const sent: string[] = [];
        const follow = createApisFetch({
            env,
            fetchImpl: async (input) => {
                if (String(input).startsWith(METADATA_IDENTITY_URL)) return new Response(token);

                sent.push(String(input));

                // The redirect names no Cache-Control.
                return new Response(null, {
                    status: 308,
                    headers: { location: drawing('comp_00000000000000000000000002') },
                });
            },
        });

        const old = drawing('cmp_00000000000000000000000002');

        await assert.rejects(follow(old, {}, proof), /breaks the v2 contract/);
        assert.deepEqual(sent, [old]);
        assert.deepEqual(drained(), ['missing_header']);
    }
});

test('one reply object served to two requests is checked for each', async () => {
    const shared = new Response(null, {
        status: 204,
        headers: { 'cache-control': 'no-store' },
    });
    const serve: (url: string, init?: RequestInit) => Promise<Response> = async () => shared;

    // An /api path is out of scope, and a DELETE answers 204. A create declares none.
    await apisCall(serve, 'https://apis.test/api/x');
    await apisCall(serve, URL_OF_PATH, { method: 'DELETE' });
    assert.deepEqual(drained(), []);
    await assert.rejects(
        apisCall(serve, 'https://apis.test/v2/components', { method: 'POST' }),
        /undeclared_status/,
    );
    assert.deepEqual(drained(), ['undeclared_status']);
});

test('a redirect followed inside a call is checked as the request that answered it', async () => {
    const LIST = 'https://apis.test/v2/components';
    const problem: Double = async () =>
        Response.json(PROBLEM, { status: 404, headers: problemHeaders });

    // The inner call's 404 is one its own route declares, and the outer route declares none.
    const wrapper: Double = async () => apisCall(problem, URL_OF_PATH);

    assert.equal((await apisCall(wrapper, LIST)).status, 404);
    assert.deepEqual(drained(), []);
    await assert.rejects(apisCall(problem, LIST), /undeclared_status/);
    assert.ok(drained().includes('undeclared_status'));
});

test('a body read before the call receives its reply is a violation', async () => {
    const read: Double = async () => {
        const reply = Response.json(PROBLEM, { status: 404, headers: problemHeaders });

        await reply.text();

        return reply;
    };

    await assert.rejects(apisCall(read, URL_OF_PATH), /body_used/);
    assert.deepEqual(drained(), ['body_used']);
});

// Runs `body` as a test file of its own under the setup module.
const runFile = (t: test.TestContext, body: string, env: Record<string, string>) => {
    const dir = mkdtempSync(path.join(tmpdir(), 'reply-check-'));
    const file = path.join(dir, 'double.test.mts');
    const report = path.join(dir, 'report.jsonl');
    const urlOf = (name: string) => new URL(name, import.meta.url).href;

    t.after(() => rmSync(dir, { recursive: true, force: true }));
    writeFileSync(report, '');
    writeFileSync(
        file,
        `import test from 'node:test';
         import { apisCall } from '${urlOf('../apis/call.ts')}';
         import { retryingFetch } from '${urlOf('../search/datasetsFetch.ts')}';
         import { contractExempt } from '${urlOf('./contractReplies.ts')}';
         test('t', async () => { ${body} });`,
    );

    const { status } = spawnSync(
        process.execPath,
        ['--import', urlOf('./replyCheck.ts'), '--test', file],
        {
            env: {
                ...process.env,
                NODE_TEST_CONTEXT: undefined,
                DFO_V2_REPLY_REPORT: report,
                ...env,
            },
        },
    );
    const lines = readFileSync(report, 'utf8').split('\n').filter(Boolean);

    return { status, found: lines.map((line) => JSON.parse(line)) };
};

test('a violation the code under test swallows fails its file, and report mode records it', (t) => {
    // The wrapper receives the reply through `apisCall` and so does its caller: one record.
    const swallowed = `
        const wrapper = retryingFetch({ fetchImpl: async () => new Response('{}', { status: 299 }) });
        await apisCall(wrapper, '${PATH}').catch(() => {});`;

    assert.equal(runFile(t, swallowed, { DFO_V2_REPLY_CHECK: 'enforce' }).status, 1);
    assert.equal(runFile(t, swallowed, { DFO_V2_REPLY_CHECK: 'off' }).status, 0);

    const { status, found } = runFile(t, swallowed, { DFO_V2_REPLY_CHECK: 'report' });

    assert.equal(status, 0);
    assert.deepEqual(
        found.map(({ kind }) => kind),
        ['undeclared_status'],
    );
});

test('an audit names what each exemption hides, and one that hides nothing', (t) => {
    const good = JSON.stringify(PROBLEM);
    const headers = JSON.stringify(Object.fromEntries(problemHeaders));
    const calls = `
        const send = (body, why) => apisCall(async () => contractExempt(new Response(body, { status: 404, headers: ${headers} }), why), '${PATH}');
        await send('{', 'cut short');
        await send('${good}', 'whole');`;

    assert.deepEqual(
        runFile(t, calls, { DFO_V2_REPLY_CHECK: 'report', DFO_V2_REPLY_AUDIT: '1' }).found.map(
            ({ kind, exempt }) => [kind, exempt],
        ),
        [
            ['body_not_json', 'cut short'],
            ['needless_exemption', 'whole'],
        ],
    );
    assert.deepEqual(runFile(t, calls, { DFO_V2_REPLY_CHECK: 'report' }).found, []);
});
