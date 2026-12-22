/**
 * `mcpAssets.ts`: which /mcp/presentation/* paths are public assets.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { mcpAssetPath } from '../mcpAssets.ts';

const accepted: string[][] = [
    ['presentation', 'theme-0123abcdef01.css'],
    ['presentation', 'prefab-1.2.3', 'renderer.js'],
    ['presentation', 'prefab-10.0.12', 'chunk_a-b9.css'],
    ['presentation', 'prefab-0.21.1', 'purify.es-B0GVEFWD.js'],
    ['presentation', 'prefab-0.21.1', 'mermaid-parser.core-Ld8s4Ha6.js'],
    ['presentation', 'fonts', 'colfax-regular.woff2'],
];

const rejected: string[][] = [
    [],
    ['presentation'],
    ['presentation', 'theme-XYZ.css'],
    ['presentation', 'theme-abc.css', 'extra'],
    ['presentation', 'prefab-1.2', 'renderer.js'],
    ['presentation', 'prefab-1.2.3'],
    ['presentation', 'prefab-1.2.3', 'renderer.map'],
    ['presentation', 'prefab-1.2.3', '..'],
    ['presentation', 'prefab-1.2.3', '../x.js'],
    ['presentation', 'prefab-1.2.3', 'a..js'],
    ['presentation', 'prefab-1.2.3', '.js'],
    ['presentation', 'prefab-1.2.3', 'a.js.'],
    ['presentation', 'prefab-1.2.3', 'a/b.js'],
    ['presentation', 'prefab-1.2.3', 'a.js', 'more'],
    ['presentation', 'prefab-..', 'renderer.js'],
    ['presentation', 'fonts', 'Colfax.woff2'],
    ['presentation', 'fonts', 'a.woff'],
    ['presentation', 'fonts', '..'],
    ['presentation', 'fonts', 'a/b.woff2'],
    ['presentation', 'fonts', 'a.woff2', 'more'],
    ['presentation', 'other', 'a.woff2'],
    ['other', 'fonts', 'a.woff2'],
    ['other', 'theme-abc.css'],
];

test('a public asset path maps to its harness path', () => {
    for (const path of accepted) {
        assert.equal(mcpAssetPath(path), path.join('/'));
    }
});

test('any other path is not an asset', () => {
    assert.equal(mcpAssetPath(undefined), undefined);

    for (const path of rejected) {
        assert.equal(mcpAssetPath(path), undefined, path.join('/'));
    }
});
