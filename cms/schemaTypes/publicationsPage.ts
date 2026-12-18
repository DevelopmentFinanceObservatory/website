import { defineField, defineType } from 'sanity';

import { filled, LIMITS } from './limits';

/** The Publications page, at /about/publications: its heading, the sentence
 *  under it, and its title and description. The publications are documents
 *  of their own. */
export const publicationsPage = defineType({
    name: 'publicationsPage',
    title: 'Publications page',
    type: 'document',
    fields: [
        defineField({
            name: 'title',
            title: 'Heading',
            type: 'string',
            validation: (rule) => rule.required().max(LIMITS.pageTitle).custom(filled),
        }),
        defineField({
            name: 'lead',
            title: 'Introduction',
            description: 'The sentence under the heading.',
            type: 'text',
            rows: 2,
            validation: (rule) => rule.required().max(LIMITS.pageLead).custom(filled),
        }),
        defineField({
            name: 'seo',
            title: 'Search and link previews',
            type: 'seo',
            validation: (rule) => rule.required(),
        }),
    ],
    preview: { prepare: () => ({ title: 'Publications page' }) },
});
