import { defineField, defineType } from 'sanity';

import { filled, LIMITS } from './limits';

/** A page whose editable copy is a heading, the sentence under it, and its
 *  title and description. */
const headedPage = ({ name, title, place }: { name: string; title: string; place: string }) =>
    defineType({
        name,
        title,
        description: place,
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
        preview: { prepare: () => ({ title }) },
    });

/** The Publications page, at /about/publications. The publications are
 *  documents of their own. */
export const publicationsPage = headedPage({
    name: 'publicationsPage',
    title: 'Publications page',
    place: 'The heading and introduction above the list at /about/publications.',
});

/** The Data page, at /data. Its example searches come from the search
 *  catalogue, which checks that each one finds data. */
export const dataPage = headedPage({
    name: 'dataPage',
    title: 'Data page',
    place: 'The heading and introduction beside the figures under the search box at /data.',
});
