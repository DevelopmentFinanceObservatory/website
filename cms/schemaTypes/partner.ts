import { defineField, defineType } from 'sanity';

import { imageField } from './image';
import { filled, LIMITS, PARTNER_LOGO, websiteNotLibrary } from './limits';

/** A funder, whose logo the footer shows under the funder statement. Each
 *  is a document of its own, so a refused one holds back no other. */
export const partner = defineType({
    name: 'partner',
    title: 'Funder',
    type: 'document',
    fields: [
        defineField({
            name: 'name',
            title: 'Name',
            description: 'Read out in place of the logo, for a reader who cannot see it.',
            type: 'string',
            validation: (rule) => rule.required().max(LIMITS.alt).custom(filled),
        }),
        imageField({
            name: 'logo',
            title: 'Logo',
            description: 'Shown on the dark footer, so a light logo on a transparent ground.',
            rule: PARTNER_LOGO,
        }),
        defineField({
            name: 'href',
            title: 'Address',
            description: "The funder's website, which the logo opens in a new tab.",
            type: 'url',
            validation: (rule) => rule.required().custom(websiteNotLibrary),
        }),
        defineField({
            name: 'order',
            title: 'Order',
            description:
                'Logos show from the lowest number, and two with the same number by name. The footer shows the first six.',
            type: 'number',
            initialValue: 10,
            validation: (rule) => rule.required(),
        }),
    ],
    orderings: [
        {
            title: 'As on the site',
            name: 'order',
            by: [
                { field: 'order', direction: 'asc' },
                { field: 'name', direction: 'asc' },
            ],
        },
    ],
    preview: { select: { title: 'name', media: 'logo' } },
});
