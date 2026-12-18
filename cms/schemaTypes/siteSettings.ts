import { defineField, defineType } from 'sanity';

import { imageField } from './image';
import { email, filled, LIMITS, SHARE_IMAGE } from './limits';
import { paragraphsField } from './paragraphs';

export const siteSettings = defineType({
    name: 'siteSettings',
    title: 'Site settings',
    type: 'document',
    fields: [
        paragraphsField({
            name: 'attribution',
            title: 'Funder statement',
            description: 'The paragraph in the footer. Select words to link them.',
            max: LIMITS.attribution,
            place: 'The footer',
        }),
        defineField({
            name: 'contactEmail',
            title: 'Contact email',
            description:
                'The contact button, every link that leads to the contact email, and the AI policy page write to this address. The documentation and the prototypes pages state their own.',
            type: 'string',
            validation: (rule) =>
                rule
                    .required()
                    .custom((address) =>
                        email(address) !== null ? true : 'Write one plain email address.',
                    ),
        }),
        defineField({
            name: 'contactHeading',
            title: 'Contact heading',
            description: 'The large line in the footer, above the contact button.',
            type: 'text',
            rows: 3,
            validation: (rule) => rule.required().max(LIMITS.contactHeading).custom(filled),
        }),
        defineField({
            name: 'contactLabel',
            title: 'Contact button label',
            description: 'The button writes to the contact email above.',
            type: 'string',
            validation: (rule) => rule.required().max(LIMITS.navLabel).custom(filled),
        }),
        defineField({
            name: 'seo',
            title: 'Default search and link previews',
            description:
                'The title of every page that sets no title of its own, and the description of every page that sets no description of its own. The home page sets both.',
            type: 'seo',
            validation: (rule) => rule.required(),
        }),
        imageField({
            name: 'shareImage',
            title: 'Default share image',
            description:
                'The picture a link to the site shows in Slack, LinkedIn, X, and the like, on every page without its own. Without one, links show the card the site draws, with the DFO mark and its name. A service can keep an image it has fetched for days.',
            rule: SHARE_IMAGE,
            optional: true,
        }),
    ],
    preview: { prepare: () => ({ title: 'Site settings' }) },
});
