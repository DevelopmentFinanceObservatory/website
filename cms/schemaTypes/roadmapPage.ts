import { defineField } from 'sanity';

import { headedPage } from './headedPage';
import { filled, LIMITS } from './limits';

const text = (name: string, title: string, max: number, description?: string) =>
    defineField({
        name,
        title,
        description,
        type: max > LIMITS.placeholder ? 'text' : 'string',
        ...(max > LIMITS.placeholder ? { rows: 2 } : {}),
        validation: (rule) => rule.required().max(max).custom(filled),
    });

/** What the request form says on one track of the roadmap. */
const track = (name: string, title: string) =>
    defineField({
        name,
        title,
        type: 'object',
        options: { collapsible: true, collapsed: true },
        fields: [
            text('lead', 'Bar text', LIMITS.pageLead, 'The second line of the dark bar.'),
            text('title', 'Dialog title', LIMITS.pageTitle),
            text('ask', 'Question', LIMITS.requestAsk, 'What the form asks for, above the field.'),
            text('placeholder', 'Field placeholder', LIMITS.placeholder),
        ],
        validation: (rule) => rule.required(),
    });

/** The Roadmap, at /data/roadmap: the heading, introduction, and metadata,
 *  and the words of the request form on each track. The roadmap's releases
 *  come from the docs corpus, and the requests people send reach the DFO
 *  team, not the CMS. */
export const roadmapPage = headedPage({
    name: 'roadmapPage',
    title: 'Roadmap page',
    place: 'The heading and introduction of /data/roadmap and the words of its request form. The releases come from the docs.',
    more: [
        defineField({
            name: 'request',
            title: 'Request form',
            description: 'The dark bar above the upcoming items and the dialog its button opens.',
            type: 'object',
            fields: [
                text('heading', 'Bar heading', LIMITS.label),
                text('button', 'Bar button', LIMITS.label),
                text('emailPlaceholder', 'Email field placeholder', LIMITS.placeholder),
                text('send', 'Send button', LIMITS.label),
                text(
                    'thanks',
                    'Thanks',
                    LIMITS.pageLead,
                    'Shown in the dialog once a request is sent.',
                ),
                track('data', 'Data track'),
                track('platform', 'Platform track'),
                track('aiTools', 'AI tools track'),
            ],
            validation: (rule) => rule.required(),
        }),
    ],
});
