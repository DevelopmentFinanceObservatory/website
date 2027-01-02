/**
 * SEARCH_API_SURFACES names the public v1 mirrors that /openapi.json documents.
 */
import '../../test/serverModules.ts';

import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, sep } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { SEARCH_API_SURFACES } from '../surfaces.ts';

const V1 = fileURLToPath(new URL('../../../app/api/v1', import.meta.url));

// Studio's own card reads. Each chooses between two dfo-apis paths for the
// page, so they are no mirror of one and stay out of /openapi.json.
const STUDIO_READS = new Set(['studio/components', 'studio/components/revisions/data']);

// Every route handler under /api/v1 that forwards to SEARCH_API_BASE, with
// its surface: its directory below /api/v1 less the dynamic segments.
const apisRoutes = readdirSync(V1, { recursive: true, encoding: 'utf8' })
    .filter((file) => file.endsWith('route.ts'))
    .map((file) => ({
        surface: dirname(file)
            .split(sep)
            .filter((segment) => segment !== '.' && !segment.startsWith('['))
            .join('/'),
        source: readFileSync(join(V1, file), 'utf8'),
    }))
    .filter(
        ({ surface, source }) => source.includes('searchApiBase()') && !STUDIO_READS.has(surface),
    );

test('SEARCH_API_SURFACES: lists every /api/v1 surface that forwards to SEARCH_API_BASE', () => {
    const surfaces = new Set(apisRoutes.map(({ surface }) => surface));

    assert.deepEqual([...surfaces].sort(), [...SEARCH_API_SURFACES].sort());
});

test("SEARCH_API_SURFACES: each surface's routes forward to its own dfo-apis path", () => {
    assert.ok(apisRoutes.length >= SEARCH_API_SURFACES.length);

    for (const { surface, source } of apisRoutes) {
        assert.ok(source.includes(`\${searchApiBase()}/api/${surface}`), surface);
    }
});

test('the Datasets API routes below /api/v1/datasets/ count on the datasets allowance, the mint door on api', () => {
    const read = (file: string) => readFileSync(join(V1, file), 'utf8');

    assert.match(read('datasets/[...path]/route.ts'), /surface: 'datasets'/);
    assert.match(read('datasets/route.ts'), /surface: 'api'/);
    assert.doesNotMatch(read('datasets/route.ts'), /surface: 'datasets'/);
});

test('the public v1 Graph route wires conditional reads and preflights to Graph', async (t) => {
    const { NextRequest } = await import('next/server.js');
    const { accessDeps } = await import('../forward.ts');
    const { GET, OPTIONS } = await import('../../../app/api/v1/graph/[...path]/route.ts');
    const base = process.env.SEARCH_API_BASE;

    process.env.SEARCH_API_BASE = 'https://apis.test';
    t.after(() => {
        if (base === undefined) delete process.env.SEARCH_API_BASE;
        else process.env.SEARCH_API_BASE = base;
    });

    t.mock.method(accessDeps, 'visitorLimits', () => false);
    t.mock.method(accessDeps, 'admit', async () => ({
        refusedBy: null,
        verdicts: { minute: { allowed: true, limit: 120, remaining: 119, reset: 30 } },
    }));
    t.mock.method(accessDeps, 'hitAddress', async () => ({
        allowed: true,
        limit: 600,
        remaining: 599,
        reset: 30,
    }));

    const upstream = t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
        assert.equal(url, 'https://apis.test/api/graph/variables?format=json');
        const headers = new Headers(init.headers);
        assert.equal(headers.get('origin'), 'https://reader.test');

        if (init.method === 'OPTIONS') {
            assert.equal(headers.get('access-control-request-method'), 'GET');
            assert.equal(headers.get('access-control-request-headers'), 'if-none-match');
            assert.equal(init.body, undefined);
            return new Response(null, {
                status: 204,
                headers: { 'access-control-allow-origin': '*' },
            });
        }

        assert.equal(init.method, 'GET');
        assert.equal(headers.get('if-none-match'), '"graph"');
        return new Response(null, { status: 304, headers: { etag: '"graph"' } });
    });
    const url = 'https://site.test/api/v1/graph/variables?format=json';
    const context = { params: Promise.resolve({ path: ['variables'] }) };
    const read = await GET(
        new NextRequest(url, {
            headers: { origin: 'https://reader.test', 'if-none-match': '"graph"' },
        }),
        context,
    );

    assert.equal(read.status, 304);
    assert.equal(read.headers.get('etag'), '"graph"');

    const preflight = await OPTIONS(
        new NextRequest(url, {
            method: 'OPTIONS',
            headers: {
                origin: 'https://reader.test',
                'access-control-request-method': 'GET',
                'access-control-request-headers': 'if-none-match',
            },
            body: 'ignored',
        }),
        context,
    );

    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers.get('access-control-allow-origin'), '*');
    assert.equal(upstream.mock.callCount(), 2);
});
