import { type ArrayOptions, defineArrayMember, defineField, defineType } from 'sanity';

import { filled, LIMITS, websiteNotLibrary } from './limits';
import { headline } from './modules/hero';
import { paragraphsField } from './paragraphs';

// The layout fixes how many sections, figures, and cards there are and
// where each sits, so an editor writes into each place and cannot reorder,
// add, or remove one. The seed fills every place.
const FIXED_PLACES: ArrayOptions = {
    sortable: false,
    disableActions: ['add', 'addBefore', 'addAfter', 'remove', 'duplicate'],
};

/**
 * The About page. The layout fixes its places: five numbered sections, three
 * figures after section 03, and three audience cards after section 05, which
 * the page numbers itself (03/A, 05/B).
 */
export const aboutPage = defineType({
    name: 'aboutPage',
    title: 'About page',
    type: 'document',
    fields: [
        defineField({
            name: 'hero',
            title: 'Hero',
            type: 'hero',
            validation: (rule) => rule.required(),
        }),
        defineField({
            name: 'sections',
            title: 'Sections',
            description: `The ${LIMITS.aboutSections} numbered sections, 01 to 05, in order. The figures follow section 03, and the audience cards section 05.`,
            type: 'array',
            of: [
                defineArrayMember({
                    name: 'aboutSection',
                    title: 'Section',
                    type: 'object',
                    fields: [
                        defineField({
                            name: 'heading',
                            title: 'Heading',
                            type: 'string',
                            validation: (rule) =>
                                rule.required().max(LIMITS.sectionHeading).custom(filled),
                        }),
                        defineField({
                            name: 'standfirst',
                            title: 'Standfirst',
                            description: 'The larger line under the heading. Leave empty for none.',
                            type: 'text',
                            rows: 2,
                            validation: (rule) =>
                                rule
                                    .max(LIMITS.standfirst)
                                    .custom((value: string | undefined) =>
                                        value === undefined || value.trim() === ''
                                            ? true
                                            : filled(value),
                                    ),
                        }),
                        paragraphsField({
                            name: 'body',
                            title: 'Text',
                            description: 'One block per paragraph. Select words to link them.',
                            max: LIMITS.sectionBody,
                            place: 'A section',
                        }),
                    ],
                    preview: { select: { title: 'heading' } },
                }),
            ],
            options: FIXED_PLACES,
            validation: (rule) => rule.required().length(LIMITS.aboutSections),
        }),
        defineField({
            name: 'stats',
            title: 'Figures',
            description: `The ${LIMITS.aboutStats} figures after section 03, in order.`,
            type: 'array',
            of: [
                defineArrayMember({
                    name: 'aboutStat',
                    title: 'Figure',
                    type: 'object',
                    fields: [
                        defineField({
                            name: 'value',
                            title: 'Figure',
                            description: `Such as 56% or -$19 billion. The box holds two rows of eight characters, up to ${LIMITS.statValue}.`,
                            type: 'string',
                            validation: (rule) =>
                                rule.required().max(LIMITS.statValue).custom(filled),
                        }),
                        defineField({
                            name: 'description',
                            title: 'Text',
                            type: 'text',
                            rows: 4,
                            validation: (rule) =>
                                rule.required().max(LIMITS.panelText).custom(filled),
                        }),
                        defineField({
                            name: 'source',
                            title: 'Source',
                            description:
                                'The publisher the figure comes from, a link to the data, and the day the data describes, shown under the text.',
                            type: 'object',
                            // A warning, which leaves Publish open, since the
                            // seed holds no sources and the site shows a
                            // figure without one. `required()`, even as a warning,
                            // checks the empty source's own fields and holds
                            // Publish back.
                            validation: (rule) =>
                                rule
                                    .custom((value) =>
                                        value
                                            ? true
                                            : 'Add where the figure comes from before it goes live.',
                                    )
                                    .warning(),
                            fields: [
                                defineField({
                                    name: 'label',
                                    title: 'Publisher',
                                    type: 'string',
                                    validation: (rule) =>
                                        rule.required().max(LIMITS.source).custom(filled),
                                }),
                                defineField({
                                    name: 'href',
                                    title: 'Link',
                                    type: 'url',
                                    validation: (rule) => rule.required().custom(websiteNotLibrary),
                                }),
                                defineField({
                                    name: 'asOf',
                                    title: 'As of',
                                    description: 'The page shows the month and the year.',
                                    type: 'date',
                                    validation: (rule) => rule.required(),
                                }),
                            ],
                        }),
                    ],
                    preview: { select: { title: 'value', subtitle: 'description' } },
                }),
            ],
            options: FIXED_PLACES,
            validation: (rule) => rule.required().length(LIMITS.aboutStats),
        }),
        defineField({
            name: 'audiences',
            title: 'Audience cards',
            description: `The ${LIMITS.aboutAudiences} cards after section 05, in order.`,
            type: 'array',
            of: [
                defineArrayMember({
                    name: 'audienceCard',
                    title: 'Card',
                    type: 'object',
                    fields: [
                        headline(
                            'heading',
                            'Heading',
                            `One entry per line. A line longer than the card's width wraps, up to ${LIMITS.cardLine} characters.`,
                            LIMITS.cardLines,
                            LIMITS.cardLine,
                            true,
                        ),
                        defineField({
                            name: 'body',
                            title: 'Text',
                            type: 'text',
                            rows: 4,
                            validation: (rule) =>
                                rule.required().max(LIMITS.panelText).custom(filled),
                        }),
                    ],
                    preview: {
                        select: { heading: 'heading' },
                        prepare: ({ heading }: { heading?: string[] }) => ({
                            title: (heading ?? []).join(' '),
                        }),
                    },
                }),
            ],
            options: FIXED_PLACES,
            validation: (rule) => rule.required().length(LIMITS.aboutAudiences),
        }),
        defineField({
            name: 'seo',
            title: 'Search and link previews',
            type: 'seo',
            validation: (rule) => rule.required(),
        }),
    ],
    preview: { prepare: () => ({ title: 'About page' }) },
});
