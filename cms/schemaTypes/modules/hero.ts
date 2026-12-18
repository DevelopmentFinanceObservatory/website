import { defineArrayMember, defineField, defineType } from 'sanity';

import { filled, HERO_PAGES, heroRuleOf, LIMITS, target, websiteNotLibrary } from '../limits';

/** The hero rule of the page document a field sits in (HERO_PAGES). */
const ruleOf = (document: { _type?: unknown } | undefined) =>
    typeof document?._type === 'string' ? heroRuleOf(document._type) : null;

/** A headline as one entry per line. `maxLines` is a number, or the number
 *  for the type of the document the field sits in. */
export const headline = (
    name: string,
    title: string,
    description: string,
    maxLines: number | ((type: unknown) => number),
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
            (required ? rule.required().min(1) : rule).custom(
                (value: unknown[] | undefined, context) => {
                    const most =
                        typeof maxLines === 'number' ? maxLines : maxLines(context.document?._type);

                    return (value?.length ?? 0) <= most ? true : `Write up to ${most} lines.`;
                },
            ),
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
            `One entry per line of up to ${LIMITS.heroLine} characters, as desktop and tablet show it. The home page's hero holds ${HERO_PAGES.homePage.lines} lines above its introduction, and About's holds ${HERO_PAGES.aboutPage.lines}. A longer headline is cut off at the top. A phone shows the lines of the next field, so change both.`,
            (type) => (typeof type === 'string' ? (heroRuleOf(type)?.lines ?? 0) : 0),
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
            // A page whose hero shows no introduction hides it and its
            // credit line.
            hidden: ({ document }) => !ruleOf(document)?.introduction,
            validation: (rule) =>
                rule.custom((value: string | undefined, context) => {
                    if (!ruleOf(context.document)?.introduction) {
                        return true;
                    }

                    return (value?.length ?? 0) > LIMITS.description
                        ? `Write up to ${LIMITS.description} characters.`
                        : filled(value);
                }),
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
                    const anchors = ruleOf(context.document)?.anchors ?? [];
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
            hidden: ({ document }) => !ruleOf(document)?.introduction,
            // Sanity checks the label and the link only once the credit has
            // a value.
            validation: (rule) =>
                rule.custom((value, context) =>
                    value || !ruleOf(context.document)?.introduction
                        ? true
                        : 'Write the credit line.',
                ),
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
