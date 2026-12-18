/**
 * Image fields: the reader that cuts an upload to its box (`readImage`), and
 * the addresses the image route serves (`cdnImageUrl`).
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
    assetOf,
    cdnImageUrl,
    type ImageRule,
    IMAGE_PATH,
    LIMITS,
    readImage,
    type Refusal,
} from '../content.ts';

const HASH = 'f1d2d2f924e986ac86fdf7b36c94bcdf32beec15';
const SANITY = { projectId: 'abc123', dataset: 'development' };
const SQUARE: ImageRule = {
    width: 500,
    height: 500,
    formats: ['jpg', 'png', 'webp'],
    alt: false,
    fit: 'cover',
};
const WIDE: ImageRule = { ...SQUARE, width: 1200, height: 630 };
const LOGO: ImageRule = {
    width: 480,
    height: 120,
    formats: ['png', 'svg'],
    alt: false,
    fit: 'contain',
};

const upload = (size: string, format = 'jpg', fields: Record<string, unknown> = {}) => ({
    _type: 'image',
    asset: { _type: 'reference', _ref: `image-${HASH}-${size}-${format}` },
    ...fields,
});

const srcOf = (value: unknown, rule: ImageRule = SQUARE): string => {
    const read = readImage(value, rule);

    assert.ok(read.ok, JSON.stringify(read));

    return read.copy.src;
};

const refusalOf = (value: unknown, rule: ImageRule = SQUARE): Refusal | null => {
    const read = readImage(value, rule);

    return read.ok ? null : read.refusal;
};

test('an asset id names its file on the CDN, its size and its format', () => {
    assert.deepEqual(assetOf(`image-${HASH}-1200x800-jpg`), {
        file: `${HASH}-1200x800.jpg`,
        width: 1200,
        height: 800,
        format: 'jpg',
    });

    for (const ref of [undefined, 42, `file-${HASH}-pdf`, `image-${HASH}-jpg`, 'image--1x1-jpg']) {
        assert.equal(assetOf(ref), null, String(ref));
    }
});

test('a raster image is cut to the box, as large as the crop allows, around the hotspot', () => {
    const rect = (fields: Record<string, unknown>) =>
        srcOf(upload('2000x1000', 'jpg', fields)).split('?')[1];

    // Without a hotspot the box is centred on the crop.
    assert.equal(rect({}), 'rect=500,0,1000,1000&w=500');
    assert.equal(rect({ hotspot: { x: 0.6, y: 0.5 } }), 'rect=700,0,1000,1000&w=500');
    // A hotspot near an edge moves the box only as far as the image goes.
    assert.equal(rect({ hotspot: { x: 0.95, y: 0.5 } }), 'rect=1000,0,1000,1000&w=500');
    assert.equal(rect({ hotspot: { x: 0.05, y: 0.5 } }), 'rect=0,0,1000,1000&w=500');
    // The crop bounds the box, and the hotspot moves it inside the crop.
    assert.equal(
        rect({ crop: { left: 0.25, right: 0.25, top: 0, bottom: 0 }, hotspot: { x: 0.1, y: 0.5 } }),
        'rect=500,0,1000,1000&w=500',
    );
    assert.equal(
        rect({ crop: { left: 0.1, right: 0.5, top: 0.2, bottom: 0.2 } }),
        'rect=300,200,600,600&w=500',
    );

    const wide = WIDE;

    assert.equal(
        srcOf(upload('1500x1500'), wide),
        `${IMAGE_PATH}/${HASH}-1500x1500.jpg?rect=0,356,1500,788&w=1200`,
    );
    assert.deepEqual(readImage(upload('1200x630', 'png'), wide), {
        ok: true,
        copy: {
            src: `${IMAGE_PATH}/${HASH}-1200x630.png?rect=0,0,1200,630&w=1200`,
            width: 1200,
            height: 630,
            alt: '',
        },
    });
});

test('an SVG is served as uploaded where the field takes one, in the shape of a box it fills', () => {
    const rule = { ...SQUARE, formats: [...SQUARE.formats, 'svg'] };

    assert.equal(srcOf(upload('100x101', 'svg'), rule), `${IMAGE_PATH}/${HASH}-100x101.svg`);
    assert.deepEqual(refusalOf(upload('100x140', 'svg'), rule), {
        field: 'image.asset',
        reason: 'wrong-shape',
    });
    assert.equal(
        srcOf(upload('100x140', 'svg'), { ...LOGO, formats: ['svg'] }),
        `${IMAGE_PATH}/${HASH}-100x140.svg`,
    );
    assert.deepEqual(refusalOf(upload('100x100', 'svg')), {
        field: 'image.asset',
        reason: 'not-allowed',
    });
});

test('alternative text is read where the field carries it', () => {
    const rule = { ...SQUARE, alt: true };

    assert.equal(
        (
            readImage(upload('500x500', 'jpg', { alt: ' A chart ' }), rule) as {
                copy: { alt: string };
            }
        ).copy.alt,
        'A chart',
    );
    assert.equal(
        (
            readImage(upload('500x500', 'jpg', { alt: 'Ignored' }), SQUARE) as {
                copy: { alt: string };
            }
        ).copy.alt,
        '',
    );
});

test('an image that is missing, of the wrong type, too small, or malformed is refused', () => {
    const alt = { ...SQUARE, alt: true };
    const cases: [unknown, ImageRule, string, Refusal['reason']][] = [
        [undefined, SQUARE, 'image', 'missing'],
        ['x', SQUARE, 'image', 'malformed'],
        [{ _type: 'image' }, SQUARE, 'image.asset', 'missing'],
        [{ asset: 'x' }, SQUARE, 'image.asset', 'malformed'],
        [{ asset: { _ref: 'image-x' } }, SQUARE, 'image.asset', 'malformed'],
        [upload('800x800', 'gif'), SQUARE, 'image.asset', 'not-allowed'],
        [upload('800x800', 'tiff'), SQUARE, 'image.asset', 'not-allowed'],
        [upload('499x800'), SQUARE, 'image.asset', 'too-small'],
        [upload('800x499'), SQUARE, 'image.asset', 'too-small'],
        [
            upload('800x800', 'jpg', { crop: { left: 0.5, right: 0, top: 0, bottom: 0 } }),
            SQUARE,
            'image.crop',
            'too-small',
        ],
        [upload('800x800', 'jpg', { crop: { left: 1.5 } }), SQUARE, 'image.crop', 'malformed'],
        [
            upload('800x800', 'jpg', { crop: { left: 0.6, right: 0.4 } }),
            SQUARE,
            'image.crop',
            'malformed',
        ],
        [upload('800x800', 'jpg', { crop: 'x' }), SQUARE, 'image.crop', 'malformed'],
        [
            upload('800x800', 'jpg', { hotspot: { x: 'a', y: 0.5 } }),
            SQUARE,
            'image.hotspot',
            'malformed',
        ],
        [upload('800x800'), alt, 'image.alt', 'missing'],
        [upload('800x800', 'jpg', { alt: ' ' }), alt, 'image.alt', 'missing'],
        [
            upload('800x800', 'jpg', { alt: 'x'.repeat(LIMITS.alt + 1) }),
            alt,
            'image.alt',
            'too-long',
        ],
    ];

    for (const [value, rule, field, reason] of cases) {
        assert.deepEqual(refusalOf(value, rule), { field, reason }, JSON.stringify(value));
    }
});

test('the image route serves every address a reader writes, from the CDN', () => {
    for (const [size, format, fields, rule] of [
        ['2000x1000', 'jpg', { hotspot: { x: 0.95, y: 0.5 } }, SQUARE],
        ['1500x1500', 'webp', {}, WIDE],
        ['100x100', 'svg', {}, { ...SQUARE, formats: ['svg'] }],
        ['2000x300', 'png', { crop: { left: 0.1, right: 0.1, top: 0, bottom: 0 } }, LOGO],
    ] as const) {
        const src = srcOf(upload(size, format, fields), rule);
        const [path = '', query = ''] = src.split('?');
        const file = path.slice(`${IMAGE_PATH}/`.length);

        assert.equal(
            cdnImageUrl(file, query ? `?${query}` : '', SANITY),
            `https://cdn.sanity.io/images/abc123/development/${file}${query ? `?${query}` : ''}`,
        );
    }
});

test('the image route serves no address a reader would not write', () => {
    const jpg = `${HASH}-1000x800.jpg`;

    for (const [file, search] of [
        [jpg, ''],
        [jpg, '?rect=0,0,800,800'],
        [jpg, '?w=500'],
        [jpg, '?rect=0,0,800,800&w=500&w=400'],
        [jpg, '?rect=0,0,800,800&w=05'],
        [jpg, '?rect=0,0,800,800&w=500&'],
        [jpg, '?%72ect=0,0,800,800&w=500'],
        [jpg, '?rect=0,0,800,800&w=%35%30%30'],
        [`${HASH}-100x140.svg`, '?=1'],
        [`${HASH}-100x140.svg`, '?&'],
        [jpg, '?rect=0,0,800,800&w=500&fm=png'],
        [jpg, '?w=500&rect=0,0,800,800'],
        [jpg, '?rect=00,0,800,800&w=500'],
        [jpg, '?rect=300,0,800,800&w=500'],
        [jpg, '?rect=0,1,800,800&w=500'],
        [jpg, '?rect=0,0,800,800&w=801'],
        [jpg, '?rect=0,0,0,800&w=0'],
        [`${HASH}-1000x800.gif`, '?rect=0,0,800,800&w=500'],
        [`${HASH}-100x140.svg`, '?w=50'],
        [`../${jpg}`, '?rect=0,0,800,800&w=500'],
        [`${HASH}-1000x800.jpg/x`, '?rect=0,0,800,800&w=500'],
        ['x.jpg', ''],
    ]) {
        assert.equal(cdnImageUrl(file ?? '', search ?? '', SANITY), null, `${file}${search}`);
    }

    assert.ok(cdnImageUrl(jpg, '?rect=200,0,800,800&w=800', SANITY));
});

test('the image route reads the query as Next hands it, with each comma encoded', () => {
    assert.equal(
        cdnImageUrl(`${HASH}-1000x800.jpg`, '?rect=0%2C0%2C800%2C800&w=500', SANITY),
        `https://cdn.sanity.io/images/abc123/development/${HASH}-1000x800.jpg?rect=0,0,800,800&w=500`,
    );
    assert.equal(
        cdnImageUrl(`${HASH}-1000x800.jpg`, '?rect=0%2C0%2C800%2C800%26w%3D500', SANITY),
        null,
    );
});

test('a logo shows whole, its crop scaled to fit the box, and is never enlarged', () => {
    const read = (value: unknown) => readImage(value, LOGO);

    assert.deepEqual(read(upload('2000x300', 'png', { crop: { left: 0.1, right: 0.1 } })), {
        ok: true,
        copy: {
            src: `${IMAGE_PATH}/${HASH}-2000x300.png?rect=200,0,1600,300&w=480`,
            width: 480,
            height: 90,
            alt: '',
        },
    });
    // Wide enough fills the box's width, whatever its height.
    assert.equal(
        srcOf(upload('600x60', 'png'), LOGO),
        `${IMAGE_PATH}/${HASH}-600x60.png?rect=0,0,600,60&w=480`,
    );
    // An SVG scales to the box, as uploaded.
    assert.deepEqual(read(upload('100x140', 'svg')), {
        ok: true,
        copy: { src: `${IMAGE_PATH}/${HASH}-100x140.svg`, width: 86, height: 120, alt: '' },
    });
    assert.deepEqual(refusalOf(upload('300x100', 'png'), LOGO), {
        field: 'image.asset',
        reason: 'too-small',
    });
    assert.deepEqual(
        refusalOf(
            upload('600x200', 'png', { crop: { left: 0.3, right: 0.3, top: 0.3, bottom: 0.3 } }),
            LOGO,
        ),
        { field: 'image.crop', reason: 'too-small' },
    );
    assert.deepEqual(refusalOf(upload('600x200', 'jpg'), LOGO), {
        field: 'image.asset',
        reason: 'not-allowed',
    });
});
