import { defineArrayMember, defineField, defineType, type FieldDefinition } from 'sanity';

import { filled, LIMITS, writtenOnce } from './limits';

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

/** The Data page, at /data, and the searches suggested under its prompt and
 *  the home page's. */
export const dataPage = headedPage({
    name: 'dataPage',
    title: 'Data page',
    place: 'The heading and introduction beside the figures under the search box at /data.',
    more: [
        defineField({
            name: 'suggestions',
            title: 'Suggested searches',
            description:
                "The searches offered under the search box at /data and in the home page's Download a Dataset section, in this order. A click runs one as written.",
            type: 'object',
            validation: (rule) => rule.required(),
            fields: [
                defineField({
                    name: 'label',
                    title: 'Label',
                    description: 'The word before the searches.',
                    type: 'string',
                    validation: (rule) =>
                        rule.required().max(LIMITS.suggestionsLabel).custom(filled),
                }),
                defineField({
                    name: 'queries',
                    title: 'Searches',
                    description:
                        'Run each one at /data before you publish it, and again after the data changes, so that it finds data. Without any, the row is left out.',
                    type: 'array',
                    of: [
                        defineArrayMember({
                            type: 'string',
                            validation: (rule) =>
                                rule.required().max(LIMITS.suggestion).custom(filled),
                        }),
                    ],
                    validation: (rule) =>
                        rule.max(LIMITS.suggestions).custom(writtenOnce('Write each search once.')),
                }),
            ],
        }),
        defineField({
            name: 'stats',
            title: 'Figure labels',
            description:
                "The words under the catalogue's two figures beside the search box at /data and in the home page's Download a Dataset section. The figures come from the data.",
            type: 'object',
            validation: (rule) => rule.required(),
            fields: [
                defineField({
                    name: 'indicators',
                    title: 'Indicators',
                    description: 'Under the number of indicators.',
                    type: 'string',
                    validation: (rule) => rule.required().max(LIMITS.uiLabel).custom(filled),
                }),
                defineField({
                    name: 'publishers',
                    title: 'Publishers',
                    description: 'Under the number of publishers.',
                    type: 'string',
                    validation: (rule) => rule.required().max(LIMITS.uiLabel).custom(filled),
                }),
            ],
        }),
    ],
});
