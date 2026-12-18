import { defineField } from 'sanity';

import { assetOf, filled, type ImageRule, LIMITS, readImage } from './limits';

const FORMATS: Record<string, { name: string; media: string }> = {
    jpg: { name: 'JPEG', media: 'image/jpeg' },
    png: { name: 'PNG', media: 'image/png' },
    webp: { name: 'WebP', media: 'image/webp' },
    svg: { name: 'SVG', media: 'image/svg+xml' },
};

/** The formats `rule` takes, by name, such as "JPEG, PNG, or WebP". */
const named = (rule: ImageRule): string => {
    const names = rule.formats.map((format) => FORMATS[format]?.name ?? format);

    return names.length < 3
        ? names.join(' or ')
        : `${names.slice(0, -1).join(', ')}, or ${names.at(-1)}`;
};

/** The smallest raster upload `rule` takes, in words. */
const smallest = (rule: ImageRule): string =>
    rule.fit === 'cover'
        ? `at least ${rule.width} × ${rule.height} pixels`
        : `at least ${rule.width} pixels wide or ${rule.height} pixels high`;

/** What the Studio says about an image the site's reader refuses. A missing
 *  alternative text is left to its own field. */
const problem = (value: unknown, rule: ImageRule): true | string => {
    const read = readImage(value, rule);

    if (read.ok || read.refusal.field === 'image.alt') {
        return true;
    }

    const { field, reason } = read.refusal;
    const asset = assetOf((value as { asset?: { _ref?: unknown } } | undefined)?.asset?._ref);

    switch (reason) {
        case 'missing':
            return 'Upload an image.';
        case 'not-allowed':
            return `This place takes ${named(rule)}.`;
        case 'wrong-shape':
            return `An SVG shows whole, so this place takes one of its shape, ${rule.width} × ${rule.height} or the same proportions.`;
        case 'too-small':
            return field === 'image.crop'
                ? `The crop leaves less than this place needs, ${smallest(rule)}. Crop less, or upload a larger image.`
                : `The image is ${asset?.width} × ${asset?.height} pixels, and this place needs ${smallest(rule)}.`;
        default:
            return 'The image cannot be read. Upload it again.';
    }
};

/**
 * An image field drawn in the box `rule` names. The editor crops the upload
 * and marks its hotspot, and the site cuts the box out of the crop around the
 * hotspot, or for a `contain` image shows the whole crop. The validation is the site's
 * own reader (`readImage`), so the Studio refuses what the site would. A
 * field the site may show without its image is `optional`.
 */
export const imageField = ({
    name,
    title,
    description,
    rule,
    optional = false,
}: {
    name: string;
    title: string;
    description?: string;
    rule: ImageRule;
    optional?: boolean;
}) => {
    const raster = rule.formats.some((format) => format !== 'svg');
    const sizes = raster
        ? `${named(rule)}, ${rule.formats.includes('svg') ? 'a raster image ' : ''}${smallest(rule)}.`
        : `${named(rule)}.`;
    const crop = [
        rule.fit === 'cover'
            ? 'Mark the hotspot on what must stay in view.'
            : 'The image shows whole, so the hotspot does nothing. Crop away any margin.',
        rule.formats.includes('svg')
            ? rule.fit === 'cover'
                ? "An SVG shows whole, without its crop, so it needs the box's proportions."
                : 'An SVG shows whole, without its crop.'
            : '',
    ].join(' ');

    return defineField({
        name,
        title,
        description: [description, sizes, crop].filter(Boolean).join(' '),
        type: 'image',
        options: {
            // Sanity's crop comes with the hotspot. A `contain` image uses
            // the crop alone.
            hotspot: true,
            accept: rule.formats.map((format) => FORMATS[format]?.media).join(','),
        },
        fields: rule.alt
            ? [
                  defineField({
                      name: 'alt',
                      title: 'Alternative text',
                      description: 'What the image shows, for a reader who cannot see it.',
                      type: 'string',
                      validation: (alt) => alt.required().max(LIMITS.alt).custom(filled),
                  }),
              ]
            : [],
        validation: (image) =>
            (optional ? image : image.required()).custom((value) =>
                value ? problem(value, rule) : true,
            ),
    });
};
