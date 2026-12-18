import { defineField, defineType, type FieldDefinition } from 'sanity';

import { filled, LIMITS } from './limits';

/** A page whose editable copy is a heading, the sentence under it, its
 *  title and description, and the `more` fields after them. */
export const headedPage = ({
    name,
    title,
    place,
    more = [],
}: {
    name: string;
    title: string;
    place: string;
    more?: FieldDefinition[];
}) =>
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
            ...more,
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

/** The Sources page, at /data/sources. The sources and their descriptions
 *  come from the data. */
export const sourcesPage = headedPage({
    name: 'sourcesPage',
    title: 'Sources page',
    place: 'The heading and introduction above the sources at /data/sources.',
});

/** The Data page, at /data. Its example searches come from the search
 *  catalogue, which checks that each one finds data. */
export const dataPage = headedPage({
    name: 'dataPage',
    title: 'Data page',
    place: 'The heading and introduction beside the figures under the search box at /data.',
});
