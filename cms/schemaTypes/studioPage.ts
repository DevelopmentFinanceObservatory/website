import { defineArrayMember, defineField, defineType } from 'sanity';

import { COUNT_TOKEN, countFault, filled, LIMITS } from './limits';

/** The Studio landing, at /studio: its eyebrow, heading, and introduction,
 *  the pool of example prompts a visit draws from, and the message a guest
 *  reads once the free prompts are spent. */
export const studioPage = defineType({
    name: 'studioPage',
    title: 'Studio page',
    type: 'document',
    fields: [
        defineField({
            name: 'eyebrow',
            title: 'Eyebrow',
            description: 'The line above the heading.',
            type: 'string',
            validation: (rule) => rule.required().max(LIMITS.eyebrow).custom(filled),
        }),
        defineField({
            name: 'title',
            title: 'Heading',
            type: 'string',
            validation: (rule) => rule.required().max(LIMITS.pageTitle).custom(filled),
        }),
        defineField({
            name: 'lead',
            title: 'Introduction',
            type: 'text',
            rows: 3,
            validation: (rule) => rule.required().max(LIMITS.studioLead).custom(filled),
        }),
        defineField({
            name: 'prompts',
            title: 'Example prompts',
            description: `Each visit shows ${LIMITS.promptsShown} of these at random, under the prompt box. Ask each one in the Studio before you publish it, and again after the data changes, so that it draws a card.`,
            type: 'array',
            of: [
                defineArrayMember({
                    type: 'string',
                    validation: (rule) => rule.required().max(LIMITS.prompt).custom(filled),
                }),
            ],
            validation: (rule) =>
                rule
                    .required()
                    .min(LIMITS.promptsShown)
                    .max(LIMITS.prompts)
                    // The site compares the prompts trimmed.
                    // An item not yet typed in has no string to compare.
                    .custom((prompts: (string | undefined)[] | undefined) =>
                        new Set((prompts ?? []).map((prompt) => prompt?.trim())).size ===
                        (prompts ?? []).length
                            ? true
                            : 'Write each prompt once.',
                    ),
        }),
        defineField({
            name: 'guestLimit',
            title: 'Guest limit message',
            description: `Shown to a visitor who is not signed in, in place of the prompt box, once the free prompts are spent. Write ${COUNT_TOKEN} where the number of free prompts goes, and the site writes it in.`,
            type: 'text',
            rows: 2,
            validation: (rule) =>
                rule
                    .required()
                    .max(LIMITS.guestLimit)
                    .custom((value: string | undefined) => {
                        const fault = value === undefined ? null : countFault(value);

                        if (fault === 'not-allowed') {
                            return `Write ${COUNT_TOKEN} in place of the number, which the site keeps in one place.`;
                        }

                        return fault === 'malformed'
                            ? `Use braces only for one ${COUNT_TOKEN}.`
                            : filled(value);
                    }),
        }),
    ],
    preview: { prepare: () => ({ title: 'Studio page' }) },
});
