import { defineField, defineType } from 'sanity';

import { filled, LIMITS } from '../limits';

/** The SEO module, which holds a page's title and description for search
 *  engines and link previews. A page document holds it as a field of type
 *  `seo`. */
export const seo = defineType({
    name: 'seo',
    title: 'Search and link previews',
    type: 'object',
    fields: [
        defineField({
            name: 'title',
            title: 'Page title',
            description: 'The browser tab and the headline of a search result.',
            type: 'string',
            validation: (rule) => rule.required().max(LIMITS.seoTitle).custom(filled),
        }),
        defineField({
            name: 'description',
            title: 'Description',
            description: 'The text under the headline of a search result or a link preview.',
            type: 'text',
            rows: 3,
            validation: (rule) => rule.required().max(LIMITS.seoDescription).custom(filled),
        }),
    ],
});
