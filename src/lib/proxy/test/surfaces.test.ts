import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { forwardablePath, isForwardablePath } from '../surfaces.ts';

test('the public v1 and editor directories in the removal list are absent', () => {
    const root = fileURLToPath(new URL('../../../..', import.meta.url));
    const folders = readFileSync(join(root, 'v1-folders.txt'), 'utf8')
        .split('\n')
        .filter((name) => name && !name.startsWith('#'));

    assert.equal(folders.length, 7);
    for (const folder of folders) assert.equal(existsSync(join(root, folder)), false, folder);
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

// Next.js resolves the `@/` imports of a route, so `node --test` cannot load
// one; the guard is held to the routes by their source. Every route under
// /api that forwards (calls forward() or builds a target on SEARCH_API_BASE)
// is found by globbing. One with a dynamic segment builds its upstream path
// with forwardablePath, refuses dot segments with isForwardablePath before an
// encoding target builder, or admits only the exact names studioRoute lists;
// none splices its segments in raw.
const API = fileURLToPath(new URL('../../../app/api', import.meta.url));

const forwardingRoutes = readdirSync(API, { recursive: true, encoding: 'utf8' })
    .filter((file) => file.endsWith('route.ts'))
    .map((file) => ({ file, source: readFileSync(join(API, file), 'utf8') }))
    .filter(({ source }) => /\bforward\(|\$\{searchApiBase\(\)\}|SEARCH_API_BASE\}/.test(source));

test('every forwarding route with a dynamic segment refuses or encodes it before forwarding', () => {
    const dynamic = forwardingRoutes.filter(({ file }) => file.includes('['));

    assert.ok(dynamic.length >= 2);

    for (const { file, source } of dynamic) {
        assert.match(
            source,
            /\bforwardablePath\(|\bisForwardablePath\(\[[^\]]+\]\)|studioRoute\(/,
            file,
        );
        assert.doesNotMatch(source, /\.join\(['"]\/['"]\)|\$\{(path|id|revision)\}/, file);
    }
});
