import { defineField } from 'sanity';

import { headedPage } from './headedPage';
import { DATE_TOKEN, filled, LIMITS, tokenFault } from './limits';

type Check = (value: string | undefined) => true | string;

/** A group of labels shown in fixed places, one required field per key,
 *  each checked by `filled` or by the check its entry names. */
const labels = (
    name: string,
    title: string,
    description: string,
    entries: [key: string, title: string, check?: Check][],
    max: number,
) =>
    defineField({
        name,
        title,
        description,
        type: 'object',
        options: { collapsible: true, collapsed: true },
        fields: entries.map(([key, label, check = filled]) =>
            defineField({
                name: key,
                title: label,
                type: 'string',
                validation: (rule) => rule.required().max(max).custom(check),
            }),
        ),
        validation: (rule) => rule.required(),
    });

// The site writes the publication day into the snapshot's line alone.
const liveLine: Check = (value) =>
    value !== undefined && tokenFault(value, '') ? 'Use no braces in this line.' : filled(value);

const pinnedLine: Check = (value) =>
    value !== undefined && tokenFault(value, DATE_TOKEN)
        ? `Use braces only for one ${DATE_TOKEN}.`
        : filled(value);

/** The Library, at /library, and the pages of its artifacts: the list's
 *  heading, introduction, search field, filters, column headings, and empty
 *  states, and an artifact page's section headings, facts, and status
 *  lines. Admins see them while the Library is in preview, and everyone
 *  once it is open. */
export const libraryPage = headedPage({
    name: 'libraryPage',
    title: 'Library page',
    place: 'The text of /library and of each artifact page. The artifacts and their figures come from the Library itself.',
    more: [
        defineField({
            name: 'searchPlaceholder',
            title: 'Search field placeholder',
            type: 'string',
            validation: (rule) => rule.required().max(LIMITS.placeholder).custom(filled),
        }),
        defineField({
            name: 'filtersLabel',
            title: 'Filters label',
            description: 'The line above the filters.',
            type: 'string',
            validation: (rule) => rule.required().max(LIMITS.uiLabel).custom(filled),
        }),
        labels(
            'filters',
            'Filters',
            "Each filter's name while nothing in it is picked.",
            [
                ['types', 'Types'],
                ['topics', 'Topics'],
                ['sources', 'Sources'],
                ['statuses', 'Statuses'],
            ],
            LIMITS.uiLabel,
        ),
        labels(
            'columns',
            'Column headings',
            'The headings above the list of artifacts.',
            [
                ['title', 'Title and description'],
                ['topics', 'Topics'],
                ['sources', 'Sources'],
                ['status', 'Status'],
            ],
            LIMITS.uiLabel,
        ),
        labels(
            'empty',
            'Empty list',
            'What the list says in place of artifacts.',
            [
                ['none', 'Nothing published'],
                ['noMatch', 'No match for the search or filters'],
            ],
            LIMITS.uiLine,
        ),
        labels(
            'sections',
            'Artifact page sections',
            'The headings of an artifact page, also listed beside it. An artifact that names its own findings heading shows that one.',
            [
                ['artifact', 'Artifact'],
                ['findings', 'Findings'],
                ['sources', 'Sources'],
                ['method', 'Method'],
            ],
            LIMITS.uiLabel,
        ),
        labels(
            'facts',
            'Artifact page facts',
            'The labels of the facts beside an artifact.',
            [
                ['type', 'Type'],
                ['status', 'Status'],
                ['dataThrough', 'Data through'],
                ['published', 'Published'],
                ['textUpdated', 'Text updated'],
                ['topics', 'Topics'],
            ],
            LIMITS.uiLabel,
        ),
        labels(
            'status',
            'Artifact status lines',
            `The line under an artifact's status. Write ${DATE_TOKEN} in a snapshot's line where its publication day goes.`,
            [
                ['live', 'Live', liveLine],
                ['pinned', 'Snapshot', pinnedLine],
            ],
            LIMITS.uiLine,
        ),
    ],
});
