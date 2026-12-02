import { defineArrayMember, defineField, defineType } from 'sanity';

import { filled, LIMITS, target, website } from './limits';

const headline = (
    name: string,
    title: string,
    description: string,
    maxLines: number,
    maxLength: number,
    required: boolean,
) =>
    defineField({
        name,
        title,
        description,
        type: 'array',
        of: [
            defineArrayMember({
                type: 'string',
                validation: (rule) => rule.required().max(maxLength).custom(filled),
            }),
        ],
        validation: (rule) =>
            required ? rule.required().min(1).max(maxLines) : rule.max(maxLines),
    });

export const homePage = defineType({
    name: 'homePage',
    title: 'Home page',
    type: 'document',
    fields: [
        defineField({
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
                    description:
                        'The text under the headline of a search result or a link preview.',
                    type: 'text',
                    rows: 3,
                    validation: (rule) => rule.required().max(LIMITS.seoDescription).custom(filled),
                }),
            ],
        }),
        headline(
            'heroLines',
            'Hero headline',
            `One entry per line, as desktop and tablet show it. The hero holds ${LIMITS.heroLines} lines of ${LIMITS.heroLine} characters; a longer headline is cut off at the top. A phone shows the lines of the next field, so change both.`,
            LIMITS.heroLines,
            LIMITS.heroLine,
            true,
        ),
        headline(
            'heroPhoneLines',
            'Hero headline on a phone',
            `The same headline broken for a narrow screen, up to ${LIMITS.heroPhoneLines} lines of ${LIMITS.heroPhoneLine} characters. Leave empty to reuse the lines above.`,
            LIMITS.heroPhoneLines,
            LIMITS.heroPhoneLine,
            false,
        ),
        defineField({
            name: 'heroDescription',
            title: 'Hero introduction',
            type: 'text',
            rows: 4,
            validation: (rule) => rule.required().max(LIMITS.description).custom(filled),
        }),
        defineField({
            name: 'heroScrollLabel',
            title: 'Hero button label',
            description: 'The button scrolls to the first section of the page.',
            type: 'string',
            validation: (rule) => rule.required().max(LIMITS.label).custom(filled),
        }),
        defineField({
            name: 'heroScrollHref',
            title: 'Hero button target',
            description:
                '#content scrolls to the first section, /data is a page of the site, and https://… is another website.',
            type: 'string',
            validation: (rule) =>
                rule
                    .required()
                    .custom((href) =>
                        target(href) !== null
                            ? true
                            : 'Write an anchor such as #content, a path such as /data, or an https:// address. The Library is not a target.',
                    ),
        }),
        defineField({
            name: 'heroCredit',
            title: 'Hero credit line',
            type: 'object',
            fields: [
                defineField({
                    name: 'label',
                    title: 'Label',
                    type: 'string',
                    validation: (rule) => rule.required().max(LIMITS.label).custom(filled),
                }),
                defineField({
                    name: 'href',
                    title: 'Link',
                    type: 'url',
                    validation: (rule) => rule.required().custom(website),
                }),
            ],
        }),
    ],
    preview: { prepare: () => ({ title: 'Home page' }) },
});
