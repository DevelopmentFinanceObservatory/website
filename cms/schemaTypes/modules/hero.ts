import { defineArrayMember, defineField, defineType } from 'sanity';

import { filled, heroAnchorsOf, LIMITS, target, websiteNotLibrary } from '../limits';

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

/** The hero module, which holds the copy of the site's `Hero` component. A
 *  page document holds it as a field of type `hero`. */
export const hero = defineType({
    name: 'hero',
    title: 'Hero',
    type: 'object',
    fields: [
        headline(
            'lines',
            'Headline',
            `One entry per line, as desktop and tablet show it. The hero holds ${LIMITS.heroLines} lines of ${LIMITS.heroLine} characters; a longer headline is cut off at the top. A phone shows the lines of the next field, so change both.`,
            LIMITS.heroLines,
            LIMITS.heroLine,
            true,
        ),
        headline(
            'phoneLines',
            'Headline on a phone',
            `The same headline broken for a narrow screen, up to ${LIMITS.heroPhoneLines} lines of ${LIMITS.heroPhoneLine} characters. Leave empty to reuse the lines above.`,
            LIMITS.heroPhoneLines,
            LIMITS.heroPhoneLine,
            false,
        ),
        defineField({
            name: 'description',
            title: 'Introduction',
            description: `Up to ${LIMITS.description} characters, as much as the hero's panel holds on desktop.`,
            type: 'text',
            rows: 4,
            validation: (rule) => rule.required().max(LIMITS.description).custom(filled),
        }),
        defineField({
            name: 'scrollLabel',
            title: 'Button label',
            description: 'The button scrolls to the first section of the page.',
            type: 'string',
            validation: (rule) => rule.required().max(LIMITS.label).custom(filled),
        }),
        defineField({
            name: 'scrollHref',
            title: 'Button target',
            description: '#content scrolls to the first section, and /data is a page of the site.',
            type: 'string',
            validation: (rule) =>
                rule.required().custom((href, context) => {
                    const anchors = heroAnchorsOf(context.document?._type ?? '');
                    const page = anchors.length > 0 ? `${anchors.join(' or ')}, or ` : '';

                    return target(href, anchors) !== null
                        ? true
                        : `Write ${page}a path such as /data with no #. The Library and other websites are not targets.`;
                }),
        }),
        defineField({
            name: 'credit',
            title: 'Credit line',
            description: 'The small line under the introduction, linking to another website.',
            type: 'object',
            // Sanity checks the label and the link only once the credit has
            // a value.
            validation: (rule) => rule.required(),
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
                    validation: (rule) => rule.required().custom(websiteNotLibrary),
                }),
            ],
        }),
    ],
});
