/**
 * `requestLog.ts`: which requests are logged and as what, and that the line
 * carries the caller digest, the response status, the agent and the bot
 * verdict but no raw address, query string or user agent.
 */
import assert from 'node:assert/strict';
import crypto, { createHash, createHmac } from 'node:crypto';
import { once } from 'node:events';
import { createServer, IncomingMessage, request as httpRequest } from 'node:http';
import { Socket } from 'node:net';
import test from 'node:test';
import { syncBuiltinESMExports } from 'node:module';

// caller.ts reads its settings at import, so set them before loading it.
process.env.CALLER_HMAC_KEY = 'test-key';
process.env.TRUSTED_PROXY_HOPS = '2';

const { isStaticAsset, logAccount, logRequest, registerRequestLogging, requestLogEntry } =
    await import('../requestLog.ts');
const { accountFor, exportDigest } = await import('../account.ts');
const { countedCaller, requestCaller } = await import('../caller.ts');

const VISITOR = '203.0.113.7';
const CHROME =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/154.0.0.0 Safari/537.36';

test('requestLogEntry: kind and prerender for pages, API calls, RSC, prefetch and prerender requests', () => {
    const cases: [string, Record<string, string>, string, boolean][] = [
        ['/', {}, 'page', false],
        ['/embed/abc123', {}, 'page', false],
        ['/docs/guide.md', {}, 'page', false],
        ['/api/v1/search', {}, 'api', false],
        ['/api', {}, 'api', false],
        ['/v2', {}, 'api', false],
        ['/v2/search/resolve', { rsc: '1' }, 'api', false],
        ['/v/cv_a/data', {}, 'api', false],
        ['/v2ray', {}, 'page', false],
        ['/visualise', {}, 'page', false],
        ['/mcp', {}, 'api', false],
        ['/openapi.json', {}, 'api', false],
        ['/codes/rate_limited', {}, 'api', false],
        ['/apiary', {}, 'page', false],
        ['/codes', {}, 'api', false],
        ['/codesign', {}, 'page', false],
        ['/openapi.jsonx', {}, 'page', false],
        ['/mcp', { 'sec-purpose': 'prefetch;prerender' }, 'api', false],
        ['/studio', { rsc: '1' }, 'rsc', false],
        ['/studio', { rsc: '1', 'next-router-prefetch': '1' }, 'prefetch', false],
        ['/studio', { 'sec-purpose': 'prefetch' }, 'prefetch', false],
        ['/studio', { purpose: 'prefetch' }, 'prefetch', false],
        ['/studio', { 'sec-purpose': 'prefetch;prerender' }, 'page', true],
        ['/studio', { 'sec-purpose': 'prefetch; prerender' }, 'page', true],
        ['/studio', { rsc: '1', 'sec-purpose': 'prefetch;prerender' }, 'rsc', false],
        ['/studio', { rsc: '1', 'sec-purpose': 'prefetch' }, 'rsc', false],
        [
            '/studio',
            { 'next-router-prefetch': '1', 'sec-purpose': 'prefetch;prerender' },
            'prefetch',
            false,
        ],
    ];

    for (const [path, headers, kind, prerender] of cases) {
        const entry = requestLogEntry(
            { path, method: 'GET', headers: new Headers(headers) },
            undefined,
            {
                status: 200,
                finished: true,
            },
        );

        assert.deepEqual(
            { kind: entry.kind, prerender: entry.prerender },
            { kind, prerender },
            `${path} ${JSON.stringify(headers)}`,
        );
    }
});

test('requestLogEntry: source is docs_playground for the docs playground route only', () => {
    const sourceOf = (path: string, headers: Record<string, string> = {}) =>
        requestLogEntry({ path, method: 'POST', headers: new Headers(headers) }, undefined, {
            status: 200,
            finished: true,
        }).source;

    assert.equal(sourceOf('/api/docs/playground'), 'docs_playground');

    const targetOf = (path: string, playgroundTarget: string | null) =>
        requestLogEntry(
            { path, method: 'POST', headers: new Headers(), playgroundTarget },
            undefined,
            { status: 200, finished: true },
        ).playground_target;

    assert.equal(
        targetOf('/api/docs/playground', '/api/v1/search/resolve'),
        '/api/v1/search/resolve',
    );
    assert.equal(targetOf('/api/v1/search/resolve', '/api/v1/search/resolve'), null);

    for (const path of ['/api/v1/search/resolve', '/api/docs/search', '/api/docs/playground/x']) {
        // A client's own X-DFO-Source names nothing here.
        assert.equal(sourceOf(path, { 'x-dfo-source': 'docs-playground' }), null, path);
    }
});

test('isStaticAsset: framework files, images and fonts, outside the API paths', () => {
    const cases: [string, boolean][] = [
        ['/_next/static/chunks/main.js', true],
        ['/_next/image', true],
        ['/favicon.ico', true],
        ['/images/logo.SVG', true],
        ['/fonts/outfit.woff2', true],
        ['/', false],
        ['/docs/guide.md', false],
        ['/api/v1/search', false],
        ['/api/v1/presentation/chart.png', false],
        ['/v2/components/comp_a/image.png', false],
        ['/v/cv_a.svg', false],
        ['/v2ray/logo.png', true],
    ];

    for (const [path, expected] of cases) {
        assert.equal(isStaticAsset(path), expected, path);
    }
});

test('requestLogEntry: bot is true for crawlers, tools and a missing user agent, false for browsers', () => {
    // Recorded from the prod request log, plus a headless browser and missing and empty headers.
    const cases: [string | undefined, boolean][] = [
        ['facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)', true],
        ['Mozilla/5.0 (compatible; ExaSearchBot/1.0; +https://crawler.exa.ai/)', true],
        [
            'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm) Chrome/116.0.1938.76 Safari/537.36',
            true,
        ],
        [
            'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; Amazonbot/0.1; +https://developer.amazon.com/support/amazonbot) Chrome/119.0.6045.214 Safari/537.36',
            true,
        ],
        [
            'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15 (Applebot/0.1; +http://www.apple.com/go/applebot)',
            true,
        ],
        [
            'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; KeenableBot/1.0; +https://keenable.ai/bot)',
            true,
        ],
        ['curl/8.7.1', true],
        [
            'Mozilla/5.0 (Linux; Android 6.0.1; Nexus 5X Build/MMB29P) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/153.0.8010.52 Mobile Safari/537.36 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
            true,
        ],
        ['Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)', true],
        ['Slack-ImgProxy (+https://api.slack.com/robots)', true],
        ['Mozilla/5.0 (compatible; wpbot/1.4; +https://forms.gle/ajBaxygz9jSR8p8G9)', true],
        [
            'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; ClaudeBot/1.0; +claudebot@anthropic.com)',
            true,
        ],
        [
            'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; Reflectionbot/1.0; +https://reflection.ai/bot) Chrome/151.0.0.0 Safari/537.36',
            true,
        ],
        [
            'Mozilla/5.0 (Linux; Android 5.0) AppleWebKit/537.36 (KHTML, like Gecko) Mobile Safari/537.36 (compatible; Bytespider; spider-feedback@bytedance.com)',
            true,
        ],
        [
            'Mozilla/5.0 (Windows NT 6.1; WOW64) SkypeUriPreview Preview/0.5 skype-url-preview@microsoft.com',
            true,
        ],
        ['Mozilla/5.0 (compatible; Discordbot/2.0; +https://discordapp.com)', true],
        [
            'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; ChatGPT-User/1.0; +https://openai.com/bot',
            true,
        ],
        ['Chrome Privacy Preserving Prefetch Proxy', true],
        ['Mozilla/5.0 (compatible)', true],
        [
            'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/141.0.0.0 Safari/537.36',
            true,
        ],
        [undefined, true],
        ['', true],
        [CHROME, false],
        [
            'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/155.0.0.0 Safari/537.36',
            false,
        ],
        ['Mozilla/5.0 (X11; Linux x86_64; rv:155.0) Gecko/20100101 Firefox/155.0', false],
        [
            'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2.1 Mobile/15E148 Safari/604.1',
            false,
        ],
        [
            'Mozilla/5.0 (Linux; Android 14; Pixel 8 Pro) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.6478.122 Mobile Safari/537.36',
            false,
        ],
        [
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/135.0.0.0 Safari/537.36 Edg/135.0.0.0',
            false,
        ],
    ];

    for (const [userAgent, bot] of cases) {
        const headers = new Headers(userAgent === undefined ? {} : { 'user-agent': userAgent });
        const entry = requestLogEntry({ path: '/', method: 'GET', headers }, undefined, {
            status: 200,
            finished: true,
        });

        assert.equal(entry.bot, bot, String(userAgent));
    }
});

test('requestLogEntry: agent and agent_name beside the isbot verdict, with the MCP route read from the path', () => {
    const cases: [string, Record<string, string>, string, string | null, boolean][] = [
        [
            '/api/v1/datasets',
            { 'user-agent': 'python-httpx/0.28.1', 'x-dfo-client': 'dfo-python/0.4.1' },
            'sdk',
            'dfo-python',
            true,
        ],
        ['/mcp', { 'user-agent': 'Claude-User' }, 'mcp_client', 'Claude-User', true],
        ['/mcp/', { 'user-agent': 'Claude-User' }, 'mcp_client', 'Claude-User', true],
        ['/', { 'user-agent': 'Claude-User' }, 'user_fetcher', 'Claude-User', true],
        ['/mcpx', { 'user-agent': 'Claude-User' }, 'user_fetcher', 'Claude-User', true],
    ];

    for (const [path, headers, agent, agentName, bot] of cases) {
        const entry = requestLogEntry(
            { path, method: 'GET', headers: new Headers(headers) },
            undefined,
            { status: 200, finished: true },
        );

        assert.deepEqual(
            { agent: entry.agent, agent_name: entry.agent_name, bot: entry.bot },
            { agent, agent_name: agentName, bot },
            `${path} ${JSON.stringify(headers)}`,
        );
    }
});

// A server request as the HTTP parser hands it over: a raw target and raw headers.
const serverRequest = (target: string, headers: Record<string, string> = {}): IncomingMessage => {
    const request = new IncomingMessage(new Socket());
    request.url = target;
    request.method = 'GET';
    request.rawHeaders = Object.entries(headers).flat();

    return request;
};

const captureLog = (request: IncomingMessage, status = 200): unknown[] => {
    const lines: unknown[] = [];
    const original = console.log;

    console.log = (line: string) => lines.push(JSON.parse(line));

    try {
        logRequest(request, { status, finished: true });
    } finally {
        console.log = original;
    }

    return lines;
};

test('logRequest: one line with the caller digest and no address or query', () => {
    const raw = 'q=secret+search&token=abc';
    const request = serverRequest(`/embed/abc123?${raw}`, {
        host: 'developmentfinance.org',
        'user-agent': CHROME,
        'x-forwarded-for': `${VISITOR}, 198.51.100.1, 192.0.2.1`,
        'cf-connecting-ip': VISITOR,
        cookie: 'session=s3cret',
        authorization: 'Bearer t0ken',
    });
    const digest = createHmac('sha256', 'test-key').update(VISITOR).digest('hex').slice(0, 32);

    const lines = captureLog(request, 404);

    assert.deepEqual(lines, [
        {
            severity: 'INFO',
            message: 'request',
            caller: `ip:${digest}`,
            method: 'GET',
            path: '/embed/abc123',
            host: 'developmentfinance.org',
            kind: 'page',
            status: 404,
            finished: true,
            bot: false,
            agent: 'browser',
            agent_name: null,
            prerender: false,
            tier: null,
            source: null,
            playground_target: null,
        },
    ]);

    const text = JSON.stringify(lines);

    for (const secret of [VISITOR, 'secret', 'token', 's3cret', 't0ken', 'Mozilla']) {
        assert.ok(!text.includes(secret), secret);
    }
});

test('logRequest: a playground line holds the target pathname, without host or query', () => {
    const target = encodeURIComponent('https://site.test/api/v1/search/catalogue?key=secret');
    const [line] = captureLog(serverRequest(`/api/docs/playground?url=${target}&method=GET`));

    assert.deepEqual(
        {
            path: (line as { path: string }).path,
            target: (line as { playground_target: string }).playground_target,
        },
        { path: '/api/docs/playground', target: '/api/v1/search/catalogue' },
    );
    assert.ok(!JSON.stringify(line).includes('secret'));
});

test('logRequest: an /mcp line names the caller the route sends, any other line the limiter block', () => {
    const callerOn = (path: string, address: string) =>
        (captureLog(serverRequest(path, { 'x-forwarded-for': address }))[0] as { caller: string })
            .caller;
    const [first, second] = ['2001:db8:1:201::1', '2001:db8:1:2ff::1'];
    const forwarded = { 'x-forwarded-for': `${second}, 198.51.100.1, 192.0.2.1` };

    assert.equal(
        callerOn('/mcp', `${first}, 198.51.100.1, 192.0.2.1`),
        countedCaller(new Headers(forwarded)),
    );
    assert.equal(
        callerOn('/data', `${second}, 198.51.100.1, 192.0.2.1`),
        requestCaller(new Headers(forwarded)),
    );
});

test('logRequest: no client address logs a null caller', () => {
    const [line] = captureLog(serverRequest('/api/events'));

    assert.equal((line as { caller: unknown }).caller, null);
});

test('logAccount: a signed-in resolve or share names the caller and account digest; a guest, an unset key or a failed session read writes nothing', async (t) => {
    const headers = new Headers({
        'x-forwarded-for': `${VISITOR}, 198.51.100.1, 192.0.2.1`,
        cookie: 'session=s3cret',
    });
    const caller = `ip:${createHmac('sha256', 'test-key').update(VISITOR).digest('hex').slice(0, 32)}`;
    const keyed = accountFor({ EXPORT_ID_HMAC_KEY: 'export-key' });
    const unkeyed = accountFor({}, () => {});
    const userHash = exportDigest('user-1', 'export-key');
    const signedIn = async () => 'user-1';
    const cases: [
        string,
        '/api/v1/search/resolve' | '/api/share',
        () => Promise<string | null>,
        typeof keyed,
        unknown[],
    ][] = [
        [
            'signed-in resolve',
            '/api/v1/search/resolve',
            signedIn,
            keyed,
            [
                {
                    severity: 'INFO',
                    message: 'account',
                    caller,
                    user_hash: userHash,
                    path: '/api/v1/search/resolve',
                },
            ],
        ],
        [
            'signed-in share',
            '/api/share',
            signedIn,
            keyed,
            [
                {
                    severity: 'INFO',
                    message: 'account',
                    caller,
                    user_hash: userHash,
                    path: '/api/share',
                },
            ],
        ],
        ['guest', '/api/v1/search/resolve', async () => null, keyed, []],
        ['unset key', '/api/share', signedIn, unkeyed, []],
        [
            'session read rejects',
            '/api/v1/search/resolve',
            () => Promise.reject(new Error('session=s3cret')),
            keyed,
            [],
        ],
    ];
    const errors: unknown[][] = [];
    t.mock.method(console, 'error', (...args: unknown[]) => errors.push(args));

    for (const [name, path, readUserId, accountOf, expected] of cases) {
        const lines: unknown[] = [];
        const log = t.mock.method(console, 'log', (line: string) => lines.push(JSON.parse(line)));

        await logAccount(headers, path, readUserId, accountOf);
        log.mock.restore();

        assert.deepEqual(lines, expected, name);

        const text = JSON.stringify(lines);

        for (const secret of [VISITOR, 'user-1', 's3cret']) {
            assert.ok(!text.includes(secret), `${name}: ${secret}`);
        }
    }

    assert.deepEqual(errors, [['account log failed']]);
});

test('logRequest: the path is the target without its query, resolved, with //mcp kept as a path, * as itself and any other target as a placeholder', () => {
    // [target, logged path or null for a dropped static asset, kind]
    const cases: [string, string | null, string][] = [
        ['//mcp', '//mcp', 'page'],
        ['//api/v1/search?q=secret', '//api/v1/search', 'page'],
        ['/api/v1/search?q=secret#frag', '/api/v1/search', 'api'],
        ['/embed/abc123', '/embed/abc123', 'page'],
        ['/a/../mcp', '/mcp', 'api'],
        ['/x/../_next/static/a.js', null, 'page'],
        ['http://host/_next/static/x.js', null, 'page'],
        ['https://host/api/v1/search?q=secret', '/api/v1/search', 'api'],
        ['*', '*', 'page'],
        ['http://[bad/path?q=secret#frag', '/:unparsable', 'page'],
        ['http://user:pw@203.0.113.7:99999/x?q=secret', '/:unparsable', 'page'],
        ['ftp://user:pw@203.0.113.7/x?q=secret', '/:unparsable', 'page'],
        ['ws://user:pw@203.0.113.7/mcp', '/:unparsable', 'page'],
        ['file:///etc/passwd', '/:unparsable', 'page'],
        ['mailto:a@b', '/:unparsable', 'page'],
        ['example.com:443', '/:unparsable', 'page'],
    ];

    for (const [target, path, kind] of cases) {
        const lines = captureLog(serverRequest(target, { host: 'developmentfinance.org' }));

        assert.deepEqual(
            lines.map((line) => ({
                path: (line as { path: string }).path,
                kind: (line as { kind: string }).kind,
            })),
            path === null ? [] : [{ path, kind }],
            target,
        );
    }
});

test('logRequest: a static asset reads no headers and computes no caller digest', (t) => {
    const hmac = t.mock.method(crypto, 'createHmac');
    syncBuiltinESMExports();
    t.after(() => {
        hmac.mock.restore();
        syncBuiltinESMExports();
    });
    const headers = { 'X-Forwarded-For': `${VISITOR}, 198.51.100.1, 192.0.2.1` };
    const asset = serverRequest('/_next/static/chunks/main.js', headers);
    let headerReads = 0;
    Object.defineProperty(asset, 'rawHeaders', {
        get: () => {
            headerReads += 1;
            return [];
        },
    });

    assert.deepEqual(captureLog(asset), []);
    assert.equal(headerReads, 0);
    assert.equal(hmac.mock.callCount(), 0);

    // Control: a logged request makes the same mock count the digest.
    assert.equal(captureLog(serverRequest('/studio', headers)).length, 1);
    assert.equal(hmac.mock.callCount(), 1);
});

test('logRequest: a logging fault does not throw and keeps request data out of the error', (t) => {
    const errors: unknown[][] = [];
    t.mock.method(console, 'error', (...args: unknown[]) => errors.push(args));
    t.mock.method(console, 'log', () => {
        throw new Error('GET /studio?token=private-query');
    });

    assert.doesNotThrow(() =>
        logRequest(serverRequest('/studio?token=private-query'), {
            status: 200,
            finished: true,
        }),
    );
    assert.deepEqual(errors, [['request log failed']]);
});

test('server logging catches a request accepted during startup with its original headers', async (t) => {
    const lines: unknown[] = [];
    t.mock.method(console, 'log', (line: string) => lines.push(JSON.parse(line)));
    const server = createServer((request, response) => {
        // Next.js may normalise these headers before a startup request finishes.
        delete request.headers.rsc;
        delete request.headers['x-forwarded-for'];
        t.after(registerRequestLogging());
        response.statusCode = 404;
        response.end('ok');
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(() => {
        server.closeAllConnections();
        server.close();
    });
    const address = server.address();
    assert.ok(address && typeof address === 'object');

    const response = await fetch(`http://127.0.0.1:${address.port}/studio?token=private-query`, {
        headers: {
            rsc: '1',
            'user-agent': 'curl/8.7.1',
            'x-forwarded-for': `${VISITOR}, 198.51.100.1, 192.0.2.1`,
        },
    });
    assert.equal(await response.text(), 'ok');
    assert.equal(lines.length, 1);
    assert.equal((lines[0] as { kind: string }).kind, 'rsc');
    assert.equal((lines[0] as { status: number }).status, 404);
    assert.equal((lines[0] as { bot: boolean }).bot, true);
    assert.equal((lines[0] as { path: string }).path, '/studio');
    assert.equal(
        (lines[0] as { caller: string }).caller,
        `ip:${createHmac('sha256', 'test-key').update(VISITOR).digest('hex').slice(0, 32)}`,
    );
});

test(
    'server logging preserves a streamed body over 10 MiB and logs it once',
    { timeout: 10_000 },
    async (t) => {
        const lines: unknown[] = [];
        t.mock.method(console, 'log', (line: string) => lines.push(JSON.parse(line)));
        // A dev reload evaluates the module again, so its subscriber is a new function.
        const reloadedModule = '../requestLog.ts?reload';
        const reloaded = (await import(reloadedModule)) as typeof import('../requestLog.ts');
        t.after(registerRequestLogging());
        t.after(reloaded.registerRequestLogging());

        const firstChunk = Promise.withResolvers<void>();
        const server = createServer(async (request, response) => {
            assert.equal(request.readableFlowing, null);
            const hash = createHash('sha256');
            let bytes = 0;

            for await (const chunk of request) {
                bytes += chunk.length;
                hash.update(chunk);
                firstChunk.resolve();
            }

            response.end(JSON.stringify({ bytes, digest: hash.digest('hex') }));
        });
        server.listen(0, '127.0.0.1');
        await once(server, 'listening');
        t.after(() => {
            server.closeAllConnections();
            server.close();
        });
        const address = server.address();
        assert.ok(address && typeof address === 'object');

        const upload = httpRequest({
            host: '127.0.0.1',
            port: address.port,
            method: 'POST',
            path: '/mcp?token=private-query',
            headers: {
                host: 'developmentfinance.org',
                'user-agent': 'body-test',
                'x-forwarded-for': `${VISITOR}, 198.51.100.1, 192.0.2.1`,
                cookie: 'session=private-cookie',
                authorization: 'Bearer private-token',
            },
        });
        t.after(() => upload.destroy());
        const responseReady = once(upload, 'response');
        const head = Buffer.alloc(64 * 1024, 'a');
        const tail = Buffer.alloc(11 * 1024 * 1024 - head.length, 'b');
        upload.write(head);

        // The handler must receive data while the client is still uploading.
        await firstChunk.promise;
        upload.end(tail);
        const [response] = await responseReady;
        let body = '';

        for await (const chunk of response) {
            body += chunk;
        }

        assert.equal(response.statusCode, 200);
        assert.deepEqual(JSON.parse(body), {
            bytes: head.length + tail.length,
            digest: createHash('sha256').update(head).update(tail).digest('hex'),
        });
        assert.deepEqual(lines, [
            {
                severity: 'INFO',
                message: 'request',
                caller: `ip:${createHmac('sha256', 'test-key').update(VISITOR).digest('hex').slice(0, 32)}`,
                method: 'POST',
                path: '/mcp',
                host: 'developmentfinance.org',
                kind: 'api',
                status: 200,
                finished: true,
                bot: true,
                agent: 'other_bot',
                agent_name: null,
                prerender: false,
                tier: null,
                source: null,
                playground_target: null,
            },
        ]);
    },
);

const listen = async (
    t: test.TestContext,
    handler: Parameters<typeof createServer>[1],
): Promise<number> => {
    const server = createServer(handler);
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(() => {
        server.closeAllConnections();
        server.close();
    });
    const address = server.address();
    assert.ok(address && typeof address === 'object');

    return address.port;
};

test('server logging writes one line with finished true for a response that finishes', async (t) => {
    const lines: unknown[] = [];
    t.mock.method(console, 'log', (line: string) => lines.push(JSON.parse(line)));
    t.after(registerRequestLogging());
    const closed = Promise.withResolvers<void>();
    const port = await listen(t, (_request, response) => {
        response.once('close', () => closed.resolve());
        response.end('ok');
    });

    await (await fetch(`http://127.0.0.1:${port}/studio`)).text();
    // The close event follows the finish event, and must write nothing more.
    await closed.promise;

    assert.deepEqual(
        lines.map((line) => (line as { finished: boolean }).finished),
        [true],
    );
});

test(
    'server logging records the limit tier a response names, and null for any other value, and sends no tier header',
    { timeout: 5000 },
    async (t) => {
        const lines: unknown[] = [];
        t.mock.method(console, 'log', (line: string) => lines.push(JSON.parse(line)));
        t.after(registerRequestLogging());
        const port = await listen(t, (request, response) => {
            const query = new URL(request.url ?? '/', 'http://localhost').searchParams;
            const tiers = query.getAll('tier');

            if (query.has('object')) {
                // A tier passed in writeHead's headers object wins over one
                // already set.
                response.setHeader('x-dfo-limit-tier', 'key');
                response.writeHead(200, { 'X-Dfo-Limit-Tier': tiers, 'x-kept': '1' });
            } else if (query.has('array')) {
                response.writeHead(200, 'OK', ['x-kept', '1', 'x-dfo-limit-tier', tiers[0]!]);
            } else if (tiers.length > 0) {
                // Next's sendResponse copies a route handler's Response
                // headers through NodeNextResponse.appendHeader, which stores
                // each one as an array of values.
                response.setHeader('x-dfo-limit-tier', tiers);
            }

            response.end('ok');
        });

        const targets = [
            '/api/v1/search?tier=key',
            '/api/v1/search?tier=visitor',
            '/api/v1/search?tier=address',
            '/api/v1/search?tier=v-1234',
            '/api/v1/search?tier=key&tier=visitor',
            '/api/v1/search',
            '/api/v1/search?object&tier=visitor',
            '/api/v1/search?array&tier=address',
            // An API path with an image ending is a counted call, and logged.
            '/api/v1/presentation/chart.png?tier=visitor',
            // A static asset writes no line, and its header is removed all the same.
            '/images/logo.png?tier=key',
        ];
        const sent: (string | null)[] = [];
        const kept: (string | null)[] = [];

        for (const target of targets) {
            const res = await fetch(`http://127.0.0.1:${port}${target}`);
            await res.text();
            sent.push(res.headers.get('x-dfo-limit-tier'));
            kept.push(res.headers.get('x-kept'));
        }

        // The close listener writes each line after the response ends. The
        // wait is bounded, so a missing line fails the assertion below.
        for (let waits = 0; lines.length < targets.length - 1 && waits < 200; waits += 1) {
            await new Promise((resolve) => setTimeout(resolve, 5));
        }

        assert.deepEqual(
            lines.map((line) => {
                const { path, tier } = line as { path: string; tier: unknown };

                return `${path} ${tier}`;
            }),
            [
                ...['key', 'visitor', 'address', null, null, null, 'visitor', 'address'].map(
                    (tier) => `/api/v1/search ${tier}`,
                ),
                '/api/v1/presentation/chart.png visitor',
            ],
        );
        assert.deepEqual(sent, Array(targets.length).fill(null));
        assert.deepEqual(kept.slice(6, 8), ['1', '1']);
    },
);

test(
    'server logging writes one line with finished false for a response closed early',
    { timeout: 5000 },
    async (t) => {
        const lines: unknown[] = [];
        const logged = Promise.withResolvers<void>();
        t.mock.method(console, 'log', (line: string) => {
            lines.push(JSON.parse(line));
            logged.resolve();
        });
        t.after(registerRequestLogging());
        const closed = Promise.withResolvers<void>();
        const port = await listen(t, (_request, response) => {
            response.once('close', () => closed.resolve());
            // Headers and a first chunk go out, and the stream never ends.
            response.write('first chunk');
        });

        const upload = httpRequest({
            host: '127.0.0.1',
            port,
            path: '/mcp?token=private-query',
            headers: { 'user-agent': 'stream-test' },
        });
        const responseReady = once(upload, 'response');
        upload.end();
        const [response] = await responseReady;
        await once(response, 'data');
        upload.destroy();
        await closed.promise;
        await logged.promise;

        assert.equal(lines.length, 1);
        assert.deepEqual(
            {
                path: (lines[0] as { path: string }).path,
                kind: (lines[0] as { kind: string }).kind,
                status: (lines[0] as { status: number }).status,
                finished: (lines[0] as { finished: boolean }).finished,
            },
            { path: '/mcp', kind: 'api', status: 200, finished: false },
        );
    },
);

test(
    'server logging writes status 499 for a response closed before its headers were sent',
    { timeout: 5000 },
    async (t) => {
        const lines: unknown[] = [];
        const logged = Promise.withResolvers<void>();
        t.mock.method(console, 'log', (line: string) => {
            lines.push(JSON.parse(line));
            logged.resolve();
        });
        t.after(registerRequestLogging());
        const received = Promise.withResolvers<void>();
        const port = await listen(t, () => {
            // The handler sends nothing, not even the headers.
            received.resolve();
        });

        const upload = httpRequest({ host: '127.0.0.1', port, path: '/studio' });
        upload.on('error', () => {});
        upload.end();
        await received.promise;
        upload.destroy();
        await logged.promise;

        assert.equal(lines.length, 1);
        assert.deepEqual(
            {
                path: (lines[0] as { path: string }).path,
                status: (lines[0] as { status: number }).status,
                finished: (lines[0] as { finished: boolean }).finished,
            },
            { path: '/studio', status: 499, finished: false },
        );
    },
);

test('server logging logs the target as it arrived when a handler rewrites request.url', async (t) => {
    const lines: unknown[] = [];
    t.mock.method(console, 'log', (line: string) => lines.push(JSON.parse(line)));
    t.after(registerRequestLogging());
    const closed = Promise.withResolvers<void>();
    const port = await listen(t, (request, response) => {
        response.once('close', () => closed.resolve());
        request.url = '/_next/static/rewritten.js';
        response.end('ok');
    });

    await (await fetch(`http://127.0.0.1:${port}/mcp?token=private-query`)).text();
    // The line is written on close, which can follow the body's arrival.
    await closed.promise;

    assert.deepEqual(
        lines.map((line) => ({
            path: (line as { path: string }).path,
            kind: (line as { kind: string }).kind,
        })),
        [{ path: '/mcp', kind: 'api' }],
    );
});

test('server logging attaches no close listener to a static asset response', async (t) => {
    const lines: unknown[] = [];
    t.mock.method(console, 'log', (line: string) => lines.push(JSON.parse(line)));
    t.after(registerRequestLogging());
    const listeners = new Map<string, number>();
    const closed: Promise<void>[] = [];
    const port = await listen(t, (request, response) => {
        listeners.set(request.url ?? '', response.listenerCount('close'));
        const done = Promise.withResolvers<void>();
        closed.push(done.promise);
        response.once('close', () => done.resolve());
        response.end('ok');
    });

    for (const path of ['/_next/static/chunks/main.js', '/studio']) {
        await (await fetch(`http://127.0.0.1:${port}${path}`)).text();
    }
    await Promise.all(closed);

    // The logged page carries the one listener the asset lacks.
    assert.equal(
        listeners.get('/studio'),
        (listeners.get('/_next/static/chunks/main.js') ?? 0) + 1,
    );
    assert.deepEqual(
        lines.map((line) => (line as { path: string }).path),
        ['/studio'],
    );
});
