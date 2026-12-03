import pixelmatch from 'pixelmatch';
import { PNG } from 'pngjs';

export const DEFAULT_THRESHOLD = 0.001;

// Fills the area one image has and the other lacks, so a page that grew or shrank differs
// there whatever colour its background is.
const PAD = [255, 0, 255, 255] as const;

export type Comparison = {
    width: number;
    height: number;
    differing: number;
    ratio: number;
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

/** Compares two PNG buffers and returns the share of pixels that differ, with a diff image. */
export function compareImages(basePng: Buffer, headPng: Buffer): Comparison {
    const base = PNG.sync.read(basePng);
    const head = PNG.sync.read(headPng);
    const width = Math.max(base.width, head.width);
    const height = Math.max(base.height, head.height);
    const out = new PNG({ width, height });
    const differing = pixelmatch(
        pad(base, width, height).data,
        pad(head, width, height).data,
        out.data,
        width,
        height,
        { threshold: 0.1 },
    );
    return {
        width,
        height,
        differing,
        ratio: differing / (width * height),
        sizeChanged: base.width !== head.width || base.height !== head.height,
        diff: PNG.sync.write(out),
    };
}

/** A capture fails when its ratio of differing pixels is above the threshold. */
export function exceedsThreshold(ratio: number, threshold: number): boolean {
    return ratio > threshold;
}

/** Reads a threshold given as a fraction of pixels, such as 0.001 for 0.1%. */
export function parseThreshold(value: string): number {
    const parsed = Number(value);
    if (value.trim() === '' || !Number.isFinite(parsed) || parsed < 0 || parsed > 1) {
        throw new Error(`--threshold must be a fraction between 0 and 1, got "${value}"`);
    }
    return parsed;
}
