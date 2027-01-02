/**
 * The proxy's path guards and the route handlers that use them.
 */
import '../../test/serverModules.ts';

import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { forwardablePath, isForwardablePath } from '../surfaces.ts';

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

    for (const required of [
        join('graph-explorer', '[...path]', 'route.ts'),
        join('legacy-search', '[...path]', 'route.ts'),
        SAVED_DRAWING,
        join('v1', 'studio', 'components', '[id]', 'revisions', '[revision]', 'data', 'route.ts'),
    ]) {
        assert.ok(
            dynamic.some(({ file }) => file === required),
            required,
        );
    }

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
