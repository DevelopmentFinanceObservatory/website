import { defineArrayMember, defineField, defineType } from 'sanity';

import { imageField } from './image';
import { filled, LIMITS, PUBLICATION_COVER, websiteNotLibrary } from './limits';

/** A publication on the Publications page. Each is a document of its own, so
 *  a refused one holds back no other. */
export const publication = defineType({
    name: 'publication',
    title: 'Publication',
    type: 'document',
    fields: [
        defineField({
            name: 'title',
            title: 'Title',
            type: 'string',
            validation: (rule) => rule.required().max(LIMITS.publicationTitle).custom(filled),
        }),
        defineField({
            name: 'authors',
            title: 'Authors',
            description: 'Each author, or the team, as the byline names them.',
            type: 'array',
            of: [
                defineArrayMember({
                    type: 'string',
                    validation: (rule) => rule.required().max(LIMITS.author).custom(filled),
                }),
            ],
            validation: (rule) => rule.required().min(1).max(LIMITS.authors),
        }),
        defineField({
            name: 'date',
            title: 'Published',
            type: 'date',
            validation: (rule) => rule.required(),
        }),
        defineField({
            name: 'summary',
            title: 'Summary',
            type: 'text',
            rows: 6,
            validation: (rule) => rule.required().max(LIMITS.summary).custom(filled),
        }),
        // Required here, while the site's reader takes a publication without a
        // cover, since the copy file holds no images.
        imageField({
            name: 'cover',
            title: 'Cover',
            description: "The report's cover, beside its summary.",
            rule: PUBLICATION_COVER,
        }),
        defineField({
            name: 'href',
            title: 'Report address',
            description: 'The report, which View Report opens in a new tab.',
            type: 'url',
            validation: (rule) => rule.required().custom(websiteNotLibrary),
        }),
        defineField({
            name: 'order',
            title: 'Order',
            description:
                'Publications show from the lowest number, and two with the same number by title.',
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
                { field: 'title', direction: 'asc' },
            ],
        },
    ],
    preview: { select: { title: 'title', subtitle: 'date', media: 'cover' } },
});
