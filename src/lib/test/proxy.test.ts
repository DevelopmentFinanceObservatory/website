/**
 * `src/proxy.ts`: which paths its matcher runs on, and that a page load or an
 * RSC fetch gets a `dfo_v` cookie beside the /data and Graph Explorer
 * handling.
 */
import './serverModules.ts';
import { problemReply } from './contractBodies.ts';
import { setEnv } from './siteProof.ts';

import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';

import { unstable_doesMiddlewareMatch } from 'next/experimental/testing/server.js';
import { NextRequest } from 'next/server.js';

// src/proxy.ts imports `next/server` as Next's bundler resolves it; Node
// needs the file name.
registerHooks({
    resolve: (specifier, context, nextResolve) =>
        nextResolve(specifier === 'next/server' ? 'next/server.js' : specifier, context),
});

process.env.CALLER_HMAC_KEY = 'test-caller-key';
process.env.SEARCH_API_BASE = 'https://apis.test';
// The proxy reads only whether a corpus is set, so any value serves.
process.env.DOCS_CORPUS_DIR = '/docs-corpus';

const { config, proxy } = await import('../../proxy.ts');
const { readVisitor } = await import('../proxy/visitor.ts');

const matches = (path: string) =>
    unstable_doesMiddlewareMatch({ config, url: `https://developmentfinance.org${path}` });

test('the matcher runs on pages', () => {
    for (const path of [
        '/',
        '/data',
        '/data?q=debt',
        '/graph-explorer',
        '/graph-explorer/seed',
        '/docs/build/keys-and-limits',
        '/studio/abc',
        '/s/abc',
        '/apiary',
        '/codes-of-conduct',
        '/embedding-guide',
        '/mcpherson',
        '/v2ray',
        '/visualise',
        '/prototypes-archive',
    ]) {
        assert.equal(matches(path), true, path);
    }
});

test('the matcher skips the API, embeds, prototypes, static files and Next files', () => {
    for (const path of [
        '/api/v1/search/catalogue',
        '/api/auth/session',
        '/v2',
        '/v/cv_0123456789abcdef0123456789abcdef',
        '/v/cv_0123456789abcdef0123456789abcdef/data',
        '/v2/datasets/spec_a/versions',
        '/mcp',
        '/mcp/sse',
        '/openapi.json',
        '/codes/RATE_LIMITED',
        '/embed/abc',
        '/prototypes',
        '/prototypes/debt',
        '/api',
        '/codes',
        '/favicon.ico',
        '/images/LOGO.SVG',
        '/images/logo.svg',
        '/docs/build.zip',
        '/_next/static/chunks/main.js',
        '/_next/image',
    ]) {
        assert.equal(matches(path), false, path);
    }
});

const request = (path: string, headers: Record<string, string> = {}) =>
    new NextRequest(`https://developmentfinance.org${path}`, { headers });

const setCookie = (response: Response) => response.headers.get('set-cookie') ?? '';

test('a page load gets a dfo_v cookie that reads back as a visitor', async () => {
    const response = await proxy(request('/about', { 'sec-fetch-dest': 'document' }));
    const cookie = setCookie(response);
    const value = /dfo_v=([^;]+)/.exec(cookie)?.[1] ?? '';

    assert.match(cookie, /HttpOnly/i);
    assert.match(cookie, /Secure/i);
    assert.match(cookie, /SameSite=lax/i);
    assert.match(cookie, /Path=\//);
    assert.match(cookie, /Max-Age=86400/);
    assert.notEqual(readVisitor(new Headers({ cookie: `dfo_v=${value}` })), null);
});

test('a page that names no share is served without SEARCH_API_BASE', async (t) => {
    setEnv(t, { SEARCH_API_BASE: undefined });

    for (const path of ['/', '/about', '/data', '/s/preview']) {
        const response = await proxy(request(path));

        assert.equal(response.headers.get('x-middleware-next'), '1', path);
        assert.match(setCookie(response), /dfo_v=/, path);
    }
});

test('an RSC navigation or prefetch gets the cookie too', async () => {
    assert.match(
        setCookie(await proxy(request('/about', { 'sec-fetch-dest': 'empty' }))),
        /dfo_v=/,
    );
});

test('a share read the matcher adds to the pages passes with no cookie', async (t) => {
    // Next's patched console.error throws outside a request.
    t.mock.method(console, 'error', () => {});
    t.mock.method(globalThis, 'fetch', async () => problemReply(404, 'not_found'));

    for (const path of [
        '/embed/Abcd1234',
        '/s/Abcd1234/data.csv?slot=1',
        '/s/%41bcd1234/data.csv?slot=1',
        '/api/share/Abcd1234/embed-fallback',
        '/api/share/Abcd1234/cards/w1/data?slot=1',
        '/api/share/Abcd1234/cards/w1/refresh?slot=1',
    ]) {
        assert.equal(matches(path), true, path);

        const response = await proxy(request(path, { 'sec-fetch-dest': 'document' }));

        assert.equal(setCookie(response), '', path);
        assert.equal(response.headers.get('cache-control'), null, path);
        assert.equal(response.headers.get('x-middleware-next'), '1', path);
    }

    // The share page and its download link are pages to the matcher.
    for (const path of ['/s/Abcd1234', '/s/Abcd1234/download']) {
        assert.match(setCookie(await proxy(request(path))), /dfo_v=/, path);
    }
});

test('/data and the Graph Explorer keep their handling and get the cookie', async () => {
    const page = { 'sec-fetch-dest': 'document' };
    const data = await proxy(request('/data?spec=abc', page));
    const explorer = await proxy(request('/graph-explorer/seed?x=1', page));

    assert.equal(data.headers.get('x-robots-tag'), 'noindex, nofollow');
    assert.match(setCookie(data), /dfo_v=/);
    assert.equal(
        explorer.headers.get('x-middleware-request-x-dfo-request-path'),
        '/graph-explorer/seed?x=1',
    );
    assert.match(setCookie(explorer), /dfo_v=/);
});

test('other pages get neither the /data noindex nor the Graph Explorer path', async () => {
    const other = await proxy(request('/about?spec=abc', { 'sec-fetch-dest': 'document' }));

    assert.equal(other.headers.get('x-robots-tag'), null);
    assert.equal(other.headers.get('x-middleware-request-x-dfo-request-path'), null);
});

test('a flagged Studio page answers 307 without the flag and sets the variant cookie', async () => {
    const response = await proxy(
        request('/studio/abc?studio=prompt&q=x', { 'sec-fetch-dest': 'document' }),
    );
    const cookie = setCookie(response);

    assert.equal(response.status, 307);
    assert.equal(response.headers.get('location'), 'https://developmentfinance.org/studio/abc?q=x');
    assert.match(cookie, /studio_variant=prompt; Path=\/studio/);
    assert.doesNotMatch(cookie, /studio_variant=[^;]*;[^,]*(Max-Age|Expires)/i);
    assert.match(cookie, /studio_variant=[^,]*; Secure/i);
    assert.match(cookie, /dfo_v=/);
    assert.equal(response.headers.get('cache-control'), 'private, no-store');

    // Plain http to localhost (`next start` on a laptop) keeps the cookie.
    const local = await proxy(
        new NextRequest('http://localhost:3000/studio?studio=classic', {
            headers: { 'sec-fetch-dest': 'document' },
        }),
    );

    assert.match(setCookie(local), /studio_variant=classic/);
    assert.doesNotMatch(setCookie(local), /studio_variant=[^,]*; Secure/i);
});

test('a docs page answers by Accept: Markdown is rewritten to the twin, every answer varies', async () => {
    const page = { 'sec-fetch-dest': 'document' };
    const rewrite = (response: Response) => response.headers.get('x-middleware-rewrite');
    const rows: [string, string | null, string | null, string[]][] = [
        [
            '/docs/build/keys-and-limits',
            'text/markdown',
            'https://developmentfinance.org/docs/build/keys-and-limits.md',
            ['GET', 'HEAD'],
        ],
        [
            '/docs',
            'text/markdown, text/html;q=0.8',
            'https://developmentfinance.org/docs.md',
            ['GET'],
        ],
        ['/docs/build/keys-and-limits', 'text/html,*/*;q=0.8', null, ['GET']],
        ['/docs', '*/*', null, ['GET']],
        ['/docs', null, null, ['GET']],
        ['/docs/build/keys-and-limits.md', 'text/markdown', null, ['GET']],
        ['/docs/build.zip', 'text/markdown', null, ['GET']],
    ];

    for (const [path, accept, target, methods] of rows) {
        for (const method of methods) {
            const headers: Record<string, string> = accept ? { ...page, accept } : page;
            const response = await proxy(
                new NextRequest(`https://developmentfinance.org${path}`, { method, headers }),
            );

            assert.equal(rewrite(response), target, `${method} ${path} ${accept}`);
            assert.match(response.headers.get('vary') ?? '', /Accept/, path);
        }
    }

    const post = await proxy(
        new NextRequest('https://developmentfinance.org/docs', {
            method: 'POST',
            headers: { accept: 'text/markdown' },
        }),
    );

    assert.equal(rewrite(post), null);

    const other = await proxy(request('/about', { ...page, accept: 'text/markdown' }));

    assert.equal(rewrite(other), null);
    assert.equal(other.headers.get('vary'), null);
});

test('with no docs corpus set, a docs page answers 503 and other pages pass', async (t) => {
    const dir = process.env.DOCS_CORPUS_DIR;

    // Next's testing import patches console.error into a call that throws
    // outside a request, so the unconfigured line is caught here.
    const logged = t.mock.method(console, 'error', async () => {});

    delete process.env.DOCS_CORPUS_DIR;
    t.after(() => {
        process.env.DOCS_CORPUS_DIR = dir;
    });

    for (const path of ['/docs', '/docs/build/keys-and-limits']) {
        const response = await proxy(request(path, { 'sec-fetch-dest': 'document' }));

        assert.equal(response.status, 503, path);
        assert.match(response.headers.get('cache-control') ?? '', /no-store/, path);
    }

    for (const path of ['/docs/status', '/about']) {
        assert.equal((await proxy(request(path))).headers.get('x-middleware-next'), '1', path);
    }

    const lines = logged.mock.calls.map((call) => JSON.parse(String(call.arguments[0])).message);

    assert.deepEqual(lines, ['docs_corpus_unconfigured']);
});
