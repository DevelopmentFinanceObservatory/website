import { defineArrayMember, defineField, defineType } from 'sanity';

import { imageField } from './image';
import { attributionLength, email, filled, LIMITS, SHARE_IMAGE, websiteNotLibrary } from './limits';

export const siteSettings = defineType({
    name: 'siteSettings',
    title: 'Site settings',
    type: 'document',
    fields: [
        defineField({
            name: 'attribution',
            title: 'Funder statement',
            description: 'The paragraph in the footer. Select words to link them.',
            type: 'array',
            // Plain paragraphs with links, since the footer sets no headings,
            // lists, or emphasis.
            of: [
                defineArrayMember({
                    type: 'block',
                    styles: [{ title: 'Normal', value: 'normal' }],
                    lists: [],
                    marks: {
                        decorators: [],
                        annotations: [
                            {
                                name: 'link',
                                title: 'Link',
                                type: 'object',
                                fields: [
                                    defineField({
                                        name: 'href',
                                        title: 'Address',
                                        type: 'url',
                                        validation: (rule) =>
                                            rule.required().custom(websiteNotLibrary),
                                    }),
                                ],
                            },
                        ],
                    },
                }),
            ],
            validation: (rule) =>
                rule.required().custom((blocks: unknown[] | undefined) => {
                    const length = attributionLength(blocks);

                    const words = (blocks ?? [])
                        .flatMap(
                            (block) => (block as { children?: { text?: string }[] }).children ?? [],
                        )
                        .map((child) => child.text ?? '')
                        .join('');

                    if (words.trim() === '') {
                        return 'Write the statement.';
                    }

                    return length > LIMITS.attribution
                        ? `The statement is ${length} characters long. The footer holds ${LIMITS.attribution}.`
                        : true;
                }),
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
