import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { PNG } from 'pngjs';

import { compareImages, exceedsMaxPixels, measureNoise, parseMaxPixels } from '../diff.ts';

const WHITE: [number, number, number] = [255, 255, 255];
const BLACK: [number, number, number] = [0, 0, 0];

function solid(width: number, height: number, rgb: [number, number, number]): Buffer {
    const png = new PNG({ width, height });
    for (let i = 0; i < width * height; i++) png.data.set([...rgb, 255], i * 4);
    return PNG.sync.write(png);
}

// A white image with black pixels at the given (x, y) positions.
function dotted(width: number, height: number, dots: [number, number][]): Buffer {
    const png = PNG.sync.read(solid(width, height, WHITE));
    for (const [x, y] of dots) png.data.set([...BLACK, 255], (y * width + x) * 4);
    return PNG.sync.write(png);
}

describe('compareImages', () => {
    it('counts the pixels that differ and flags a page that grew', () => {
        const recoloured = compareImages(solid(10, 10, WHITE), solid(10, 10, BLACK));
        assert.equal(recoloured.differing, 100);
        assert.equal(recoloured.sizeChanged, false);

        const taller = compareImages(solid(10, 10, WHITE), solid(10, 20, WHITE));
        assert.equal(taller.sizeChanged, true);
        assert.equal(taller.differing, 100);
    });

    it('leaves out the pixels the base shots disagree on', () => {
        const base = dotted(10, 10, [[1, 1]]);
        const baseAgain = dotted(10, 10, [
            [1, 1],
            [5, 5],
        ]);
        const noise = measureNoise(base, baseAgain);
        assert.equal(noise.count, 1);

        // The head differs at the noisy pixel and at one that the base shots agree on.
        const head = dotted(10, 10, [
            [1, 1],
            [5, 5],
            [8, 8],
        ]);
        assert.equal(compareImages(base, head).differing, 2);
        assert.equal(compareImages(base, head, noise).differing, 1);
    });
});

describe('measureNoise', () => {
    it('finds none between identical shots', () => {
        const noise = measureNoise(solid(6, 6, WHITE), solid(6, 6, WHITE));
        assert.equal(noise.count, 0);
        assert.equal(noise.sizeChanged, false);
    });
});

describe('max pixels', () => {
    it('fails only above the allowance', () => {
        assert.equal(exceedsMaxPixels(0, 0), false);
        assert.equal(exceedsMaxPixels(1, 0), true);
        assert.equal(exceedsMaxPixels(5, 5), false);
    });

    it('parses a whole number and rejects anything else', () => {
        assert.equal(parseMaxPixels('25'), 25);
        for (const bad of ['abc', '-1', '1.5', '']) assert.throws(() => parseMaxPixels(bad));
    });
});
