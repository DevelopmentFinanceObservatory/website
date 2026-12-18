import { defineField } from 'sanity';

import { assetOf, filled, type ImageRule, LIMITS, RASTER_FORMATS, readImage } from './limits';

const MEDIA_TYPES: Record<string, string> = {
    jpg: 'image/jpeg',
    png: 'image/png',
    webp: 'image/webp',
    svg: 'image/svg+xml',
};

/** What the Studio says about an image the site's reader refuses. A missing
 *  alternative text is left to its own field. */
const problem = (value: unknown, rule: ImageRule, formats: string): true | string => {
    const read = readImage(value, rule);

    if (read.ok || read.refusal.field === 'image.alt') {
        return true;
    }

    const { field, reason } = read.refusal;
    const asset = assetOf((value as { asset?: { _ref?: unknown } } | undefined)?.asset?._ref);
    const box = `${rule.width} × ${rule.height} pixels`;

    switch (reason) {
        case 'missing':
            return 'Upload an image.';
        case 'not-allowed':
            return `This place takes ${formats}.`;
        case 'too-small':
            return field === 'image.crop'
                ? `The crop leaves less than ${box}. Crop less, or upload a larger image.`
                : `The image is ${asset?.width} × ${asset?.height} pixels, and this place needs at least ${box}.`;
        default:
            return 'The image cannot be read. Upload it again.';
    }
};

/**
 * An image field drawn in the box `rule` names. The editor crops the upload
 * and marks its hotspot, and the site cuts the box out of the crop around the
 * hotspot. The validation is the site's own reader (`readImage`), so the
 * Studio refuses what the site would.
 */
export const imageField = ({
    name,
    title,
    description,
    rule,
}: {
    name: string;
    title: string;
    description?: string;
    rule: ImageRule;
}) => {
    const formats = [...RASTER_FORMATS, ...(rule.svg ? ['svg'] : [])];
    const named = rule.svg ? 'JPEG, PNG, WebP, or SVG' : 'JPEG, PNG, or WebP';

    return defineField({
        name,
        title,
        description: [
            description,
            rule.svg
                ? `JPEG, PNG, or WebP of at least ${rule.width} × ${rule.height} pixels, or SVG. Mark the hotspot on what must stay in view. An SVG is shown whole, without its crop.`
                : `${named}, at least ${rule.width} × ${rule.height} pixels. Mark the hotspot on what must stay in view.`,
        ]
            .filter(Boolean)
            .join(' '),
        type: 'image',
        options: {
            hotspot: true,
            accept: formats.map((format) => MEDIA_TYPES[format]).join(','),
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
            image.required().custom((value) => (value ? problem(value, rule, named) : true)),
    });
};
