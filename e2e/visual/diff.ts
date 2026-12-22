import pixelmatch from 'pixelmatch';
import { PNG } from 'pngjs';

export const DEFAULT_MAX_PIXELS = 0;

// Fills the area one image has and the other lacks, so a page that grew or shrank differs
// there whatever colour its background is.
const PAD = [255, 0, 255, 255] as const;

// pixelmatch paints each differing pixel with this colour and every other pixel grey, so a
// pixel of exactly this colour in its output is a differing one.
const DIFF_COLOR: [number, number, number] = [255, 0, 0];

export type Noise = {
    width: number;
    height: number;
    // One byte per pixel, 1 where two shots of the same build differ.
    mask: Uint8Array;
    count: number;
    sizeChanged: boolean;
};

export type Comparison = {
    width: number;
    height: number;
    // Pixels that differ outside the noise mask.
    differing: number;
    sizeChanged: boolean;
    diff: Buffer;
};

function pad(image: PNG, width: number, height: number): PNG {
    if (image.width === width && image.height === height) return image;
    const out = new PNG({ width, height });
    for (let i = 0; i < width * height; i++) out.data.set(PAD, i * 4);
    PNG.bitblt(image, out, 0, 0, image.width, image.height, 0, 0);
    return out;
}

function match(base: PNG, head: PNG, width: number, height: number) {
    const out = new PNG({ width, height });
    const count = pixelmatch(
        pad(base, width, height).data,
        pad(head, width, height).data,
        out.data,
        width,
        height,
        { threshold: 0.1, diffColor: DIFF_COLOR },
    );
    return { out, count };
}

/** Finds the pixels that differ between two shots of one build. */
export function measureNoise(firstPng: Buffer, secondPng: Buffer): Noise {
    const first = PNG.sync.read(firstPng);
    const second = PNG.sync.read(secondPng);
    const width = Math.max(first.width, second.width);
    const height = Math.max(first.height, second.height);
    const { out, count } = match(first, second, width, height);
    const mask = new Uint8Array(width * height);
    for (let i = 0; i < mask.length; i++) {
        const at = i * 4;
        mask[i] =
            out.data[at] === DIFF_COLOR[0] &&
            out.data[at + 1] === DIFF_COLOR[1] &&
            out.data[at + 2] === DIFF_COLOR[2]
                ? 1
                : 0;
    }
    return {
        width,
        height,
        mask,
        count,
        sizeChanged: first.width !== second.width || first.height !== second.height,
    };
}

/**
 * Compares a base shot with a head shot and counts the pixels that differ, leaving out the
 * pixels in `noise`. A noise mask of another size is ignored, since a size change fails the
 * capture anyway.
 */
export function compareImages(basePng: Buffer, headPng: Buffer, noise?: Noise): Comparison {
    const base = PNG.sync.read(basePng);
    const head = PNG.sync.read(headPng);
    const width = Math.max(base.width, head.width);
    const height = Math.max(base.height, head.height);
    const paddedBase = pad(base, width, height);
    const paddedHead = pad(head, width, height);
    if (noise && noise.width === width && noise.height === height) {
        // Copy the base's pixels over the head's where the base itself is unstable, so the
        // pixels cannot differ.
        for (let i = 0; i < noise.mask.length; i++) {
            if (noise.mask[i])
                paddedHead.data.set(paddedBase.data.subarray(i * 4, i * 4 + 4), i * 4);
        }
    }
    const out = new PNG({ width, height });
    const differing = pixelmatch(paddedBase.data, paddedHead.data, out.data, width, height, {
        threshold: 0.1,
    });
    return {
        width,
        height,
        differing,
        sizeChanged: base.width !== head.width || base.height !== head.height,
        diff: PNG.sync.write(out),
    };
}

/** A capture fails when more pixels differ than `maxPixels` allows. */
export function exceedsMaxPixels(differing: number, maxPixels: number): boolean {
    return differing > maxPixels;
}

/** Reads the most pixels a capture may differ in, a whole number from 0 up. */
export function parseMaxPixels(value: string): number {
    const parsed = Number(value);
    if (value.trim() === '' || !Number.isInteger(parsed) || parsed < 0) {
        throw new Error(`--max-pixels must be a whole number of pixels, got "${value}"`);
    }
    return parsed;
}
