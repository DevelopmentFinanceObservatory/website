import { defineArrayMember, defineField, defineType } from 'sanity';

import {
    filled,
    HERO_PAGES,
    headlineMisfit,
    heroRuleOf,
    LIMITS,
    target,
    websiteNotLibrary,
} from '../limits';
import { HeroTargetInput } from '../pageInput';

/** The hero rule of the page document a field sits in (HERO_PAGES). */
const ruleOf = (document: { _type?: unknown } | undefined) =>
    typeof document?._type === 'string' ? heroRuleOf(document._type) : null;

/** Whether the hero of the page document a field sits in shows the
 *  introduction and its credit line. */
const showsCredit = (document: { _type?: unknown } | undefined): boolean =>
    Boolean(ruleOf(document)?.introduction);

// What the Studio says about a line of the hero's headline that does not
// fit its row (headlineMisfit).
const MISFIT = {
    desktop:
        'This line is wider than a row of the panel on a desktop screen, so the headline would take another row and lose its top. Shorten it, or use narrower letters.',
    tablet: 'A word of this line is wider than a tablet screen and would run past the panel. Use a shorter word.',
    phone: 'This line is wider than a phone screen. Shorten it, or carry a word to the next line.',
};

/** A headline as one entry per line. `maxLines` is a number, or the number
 *  for the type of the document the field sits in. A hero's headline also
 *  measures each line against its row, `wide` for the lines desktop and
 *  tablet show and not for a phone's. */
export const headline = (
    name: string,
    title: string,
    description: string,
    maxLines: number | ((type: unknown) => number),
    maxLength: number,
    required: boolean,
    wide?: boolean,
) =>
    defineField({
        name,
        title,
        description,
        type: 'array',
        of: [
            defineArrayMember({
                type: 'string',
                validation: (rule) =>
                    rule
                        .required()
                        .max(maxLength)
                        .custom(filled)
                        .custom((line: string | undefined) => {
                            const misfit =
                                wide === undefined
                                    ? null
                                    : // The site measures the line trimmed.
                                      headlineMisfit((line ?? '').trim(), wide);

                            return misfit ? MISFIT[misfit] : true;
                        }),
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
            `One entry per line, as desktop and tablet show it. Each line fits one row of the panel on a desktop screen, about ${LIMITS.heroLine} letters and fewer of the wide ones such as W and M, and a tablet breaks a line between its words. The home page's hero holds ${HERO_PAGES.homePage.lines} lines above its introduction, and About's holds ${HERO_PAGES.aboutPage.lines}. A phone shows the lines of the next field, so change both.`,
            (type) => (typeof type === 'string' ? (heroRuleOf(type)?.lines ?? 0) : 0),
            LIMITS.heroLine,
            true,
            true,
        ),
        headline(
            'phoneLines',
            'Headline on a phone',
            `The same headline broken for a phone, up to ${LIMITS.heroPhoneLines} lines, each of which fits a phone screen's row, about ${LIMITS.heroPhoneLine} letters. Leave empty to have a phone break the lines above between their words.`,
            LIMITS.heroPhoneLines,
            LIMITS.heroPhoneLine,
            false,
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
            description: 'The words on the button under the headline.',
            type: 'string',
            validation: (rule) => rule.required().max(LIMITS.label).custom(filled),
        }),
        defineField({
            name: 'scrollHref',
            title: 'Button target',
            description: 'The first section of this page, or another page of the site.',
            type: 'string',
            components: { input: HeroTargetInput },
            validation: (rule) =>
                rule
                    .required()
                    .custom((href, context) =>
                        target(href, ruleOf(context.document)?.anchors ?? []) !== null
                            ? true
                            : 'Pick a target from the list.',
                    ),
        }),
        defineField({
            name: 'credit',
            title: 'Credit line',
            description: 'The small line under the introduction, linking to another website.',
            type: 'object',
            hidden: ({ document }) => !showsCredit(document),
            // Sanity checks the label and the link once the credit has a
            // value, hidden or not, so each checks itself only where the
            // credit shows.
            validation: (rule) =>
                rule.custom((value, context) =>
                    value || !showsCredit(context.document) ? true : 'Write the credit line.',
                ),
            fields: [
                defineField({
                    name: 'label',
                    title: 'Label',
                    type: 'string',
                    validation: (rule) =>
                        rule.custom((value: string | undefined, context) => {
                            if (!showsCredit(context.document)) {
                                return true;
                            }

                            return (value?.length ?? 0) > LIMITS.label
                                ? `Write ${LIMITS.label} characters or fewer.`
                                : filled(value);
                        }),
                }),
                defineField({
                    name: 'href',
                    title: 'Link',
                    type: 'url',
                    validation: (rule) =>
                        rule.custom((value: string | undefined, context) => {
                            if (!showsCredit(context.document)) {
                                return true;
                            }

                            return value === undefined ? 'Required' : websiteNotLibrary(value);
                        }),
                }),
            ],
        }),
    ],
});
