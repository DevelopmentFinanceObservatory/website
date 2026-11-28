import assert from 'node:assert/strict';
import test from 'node:test';

import {
    embedFootMessage,
    embedImageRequest,
    embedImageResult,
    hostEmbedPath,
    isEmbedImageRequest,
    readEmbedFoot,
    readEmbedImageResult,
} from '../embedHost.ts';
import { embedHeightMessage } from '../embedHeight.ts';

test('a host page reads the foot and the image result its embed posts, and nothing else', () => {
    const foot = { note: 'Live data through 2023', image: true };

    assert.deepEqual(readEmbedFoot(embedFootMessage(foot)), foot);
    assert.deepEqual(readEmbedFoot(embedFootMessage({ note: null, image: false })), {
        note: null,
        image: false,
    });
    assert.equal(readEmbedImageResult(embedImageResult(true)), true);
    assert.equal(readEmbedImageResult(embedImageResult(false)), false);
    assert.equal(isEmbedImageRequest(embedImageRequest()), true);

    const strangers = [
        null,
        'dfo:embed-foot',
        embedHeightMessage(440),
        embedImageRequest(),
        { type: 'dfo:embed-foot', note: 3, image: true },
        { type: 'dfo:embed-foot', note: null },
        { type: 'dfo:embed-image-result', ok: 'yes' },
    ];

    for (const data of strangers) {
        assert.equal(readEmbedFoot(data), null, JSON.stringify(data));
        assert.equal(readEmbedImageResult(data), null, JSON.stringify(data));
    }

    assert.equal(isEmbedImageRequest(embedFootMessage(foot)), false);
});

test('a page of the site frames the embed with its foot left to the page', () => {
    assert.equal(hostEmbedPath('abc123'), '/embed/abc123?foot=host');
});
