import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { PNG } from 'pngjs';

import { compareImages, exceedsThreshold, parseThreshold } from '../diff.ts';

function solid(width: number, height: number, rgb: [number, number, number]): Buffer {
    const png = new PNG({ width, height });
    for (let i = 0; i < width * height; i++) png.data.set([...rgb, 255], i * 4);
    return PNG.sync.write(png);
}

describe('compareImages', () => {
    it('reports no difference for identical images', () => {
        const result = compareImages(
            solid(10, 10, [255, 255, 255]),
            solid(10, 10, [255, 255, 255]),
        );
        assert.equal(result.differing, 0);
        assert.equal(result.ratio, 0);
        assert.equal(result.sizeChanged, false);
    });

    it('counts every pixel of a recoloured image', () => {
        const result = compareImages(solid(10, 10, [255, 255, 255]), solid(10, 10, [0, 0, 0]));
        assert.equal(result.differing, 100);
        assert.equal(result.ratio, 1);
    });

    it('counts the extra rows of a taller page as different', () => {
        const result = compareImages(
            solid(10, 10, [255, 255, 255]),
            solid(10, 20, [255, 255, 255]),
        );
        assert.equal(result.sizeChanged, true);
        assert.equal(result.differing, 100);
        assert.equal(result.ratio, 0.5);
    });
});

describe('thresholds', () => {
    it('fails only above the threshold', () => {
        assert.equal(exceedsThreshold(0.001, 0.001), false);
        assert.equal(exceedsThreshold(0.0011, 0.001), true);
    });

    it('parses a fraction and rejects anything else', () => {
        assert.equal(parseThreshold('0.01'), 0.01);
        for (const bad of ['abc', '-1', '2', '']) assert.throws(() => parseThreshold(bad));
    });
});
