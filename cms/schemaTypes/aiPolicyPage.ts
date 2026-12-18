import { defineField, defineType } from 'sanity';

import { filled, LIMITS } from './limits';
import { paragraphsField } from './paragraphs';

/** The AI policy page, at /ai-policy: its heading, the day it last changed,
 *  its text, and its title and description. */
export const aiPolicyPage = defineType({
    name: 'aiPolicyPage',
    title: 'AI policy page',
    type: 'document',
    fields: [
        defineField({
            name: 'title',
            title: 'Heading',
            type: 'string',
            validation: (rule) => rule.required().max(LIMITS.pageTitle).custom(filled),
        }),
        defineField({
            name: 'updated',
            title: 'Last updated',
            description:
                'The day the policy last changed, shown under the heading. Change it with the policy, and leave it for a correction of spelling.',
            type: 'date',
            validation: (rule) => rule.required(),
        }),
        paragraphsField({
            name: 'body',
            title: 'Policy',
            description:
                'Headings, paragraphs, and bullets. Select words to link them or make them bold, and insert the contact email from the site settings where it belongs.',
            max: LIMITS.policyBody,
            place: 'The policy',
            rich: true,
        }),
        defineField({
            name: 'seo',
            title: 'Search and link previews',
            type: 'seo',
            validation: (rule) => rule.required(),
        }),
    ],
    preview: { prepare: () => ({ title: 'AI policy page' }) },
});
