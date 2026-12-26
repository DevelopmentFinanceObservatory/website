/**
 * `surfaces.ts`: SEARCH_API_SURFACES names exactly the /api/v1/<surface>
 * route directories that mirror SEARCH_API_BASE, so /openapi.json
 * (openapi.ts) publishes what the site proxies and nothing else.
 */
import '../../test/serverModules.ts';

import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, sep } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { forwardablePath, isForwardablePath, SEARCH_API_SURFACES } from '../surfaces.ts';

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

test('isForwardablePath: a decoded segment that would climb out of its surface is refused', () => {
    for (const path of [['..'], ['.'], ['Ab3dEf7h', '..', '..', 'skills'], ['a/b'], ['a\\b']]) {
        assert.equal(isForwardablePath(path), false, JSON.stringify(path));
    }

    for (const path of [
        [],
        ['Ab3dEf7h', 'slots', '1', 'data'],
        ['cmp_a', 'revisions', '2'],
        ['..a'],
    ]) {
        assert.equal(isForwardablePath(path), true, JSON.stringify(path));
    }
});

test('forwardablePath: encodes each decoded segment so it stays one segment below its surface', () => {
    const upstream = (segments: string[]) =>
        new URL(`https://apis.test/api/datasets${forwardablePath(segments) ?? ''}`);

    // /api/v1/datasets/%252e%252e/skills/x reaches the route as `%2e%2e`,
    // which fetch would read as `..` if spliced in raw.
    assert.equal(upstream(['%2e%2e', 'skills', 'x']).pathname, '/api/datasets/%252e%252e/skills/x');

    for (const segment of ['spec?admin=1', 'spec#frag']) {
        const url = upstream([segment, 'cv_1']);

        assert.equal(url.search, '', segment);
        assert.equal(url.hash, '', segment);
        assert.equal(url.pathname.split('/').length, 5, segment);
    }

    assert.equal(forwardablePath([]), '');
    assert.equal(forwardablePath(['..', 'skills']), undefined);
});

// Every forwarding route under /api must validate or encode dynamic segments
// before building its upstream target.
const API = fileURLToPath(new URL('../../../app/api', import.meta.url));
const SAVED_DRAWING = join('v1', 'studio', 'components', '[id]', 'route.ts');

const forwardingRoutes = readdirSync(API, { recursive: true, encoding: 'utf8' })
    .filter((file) => file.endsWith('route.ts'))
    .map((file) => ({ file, source: readFileSync(join(API, file), 'utf8') }))
    .filter(({ source }) =>
        /\b(?:forward|forwardSavedCard)\(|\$\{searchApiBase\(\)\}|SEARCH_API_BASE\}/.test(source),
    );

test('every forwarding route with a dynamic segment refuses or encodes it before forwarding', () => {
    const dynamic = forwardingRoutes.filter(({ file }) => file.includes('['));

    assert.ok(dynamic.length >= SEARCH_API_SURFACES.length + 2);

    for (const { file, source } of dynamic) {
        assert.match(
            source,
            /\bforwardablePath\(|\bisForwardablePath\(\[[^\]]+\]\)|studioRoute\(/,
            file,
        );
        let target = source;
        if (file === SAVED_DRAWING) {
            assert.match(
                source,
                /const path = canonical \? componentDrawingPath\(id\) : legacyDrawingPath\(id\);/,
            );
            assert.match(source, /const revision = savedRevision\(query\.get\('revision'\)\);/);
            assert.match(source, /if \(query\.size !== 1 \|\| revision === undefined\)/);
            target = source.replace('${path}?revision=${revision}', '');
        }
        assert.doesNotMatch(target, /\.join\(['"]\/['"]\)|\$\{(path|id|revision)\}/, file);
    }
});

test('the saved drawing route rejects unsafe ids and revisions before either upstream', async (t) => {
    const components = process.env.V2_COMPONENTS_ENABLED;
    const api = process.env.SEARCH_API_BASE;
    process.env.SEARCH_API_BASE = 'https://apis.test';
    t.after(() => {
        if (components === undefined) delete process.env.V2_COMPONENTS_ENABLED;
        else process.env.V2_COMPONENTS_ENABLED = components;
        if (api === undefined) delete process.env.SEARCH_API_BASE;
        else process.env.SEARCH_API_BASE = api;
    });

    const fetch = t.mock.method(globalThis, 'fetch', () => assert.fail('forwarded invalid input'));
    const { NextRequest } = await import('next/server.js');
    const { GET } = await import('../../../app/api/v1/studio/components/[id]/route.ts');
    const request = (id: string, search: string) =>
        GET(new NextRequest(`https://site.test/api/v1/studio/components/card?${search}`), {
            params: Promise.resolve({ id }),
        });

    for (const enabled of ['false', 'true']) {
        process.env.V2_COMPONENTS_ENABLED = enabled;
        for (const id of ['..', 'a/b', 'a\\b']) {
            const reply = await request(id, 'revision=1');
            assert.deepEqual([reply.status, (await reply.json()).code], [400, 'request_invalid']);
        }
    }

    const validId = 'cmp_00000000000000000000000001';
    for (const query of ['revision=1%26format%3Dcsv', 'revision=1&revision=2']) {
        const reply = await request(validId, query);
        assert.deepEqual([reply.status, (await reply.json()).code], [400, 'request_invalid']);
    }
    assert.equal(fetch.mock.callCount(), 0);
});

test('the Datasets API routes below /api/v1/datasets/ count on the datasets allowance, the mint door on api', () => {
    const read = (file: string) => readFileSync(join(V1, file), 'utf8');

    assert.match(read('datasets/[...path]/route.ts'), /surface: 'datasets'/);
    assert.match(read('datasets/route.ts'), /surface: 'api'/);
    assert.doesNotMatch(read('datasets/route.ts'), /surface: 'datasets'/);
});
