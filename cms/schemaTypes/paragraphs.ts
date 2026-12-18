import { defineArrayMember, defineField } from 'sanity';

import { textLength, websiteNotLibrary } from './limits';

/**
 * A field of plain paragraphs whose words an editor selects to link them, to
 * another website. The site sets no headings, lists, or emphasis in them, and
 * its reader narrows the blocks to runs of text (src/lib/cms/content.ts).
 * `place` names where the text shows, for the message past `max` characters.
 */
export const paragraphsField = ({
    name,
    title,
    description,
    max,
    place,
}: {
    name: string;
    title: string;
    description: string;
    max: number;
    place: string;
}) =>
    defineField({
        name,
        title,
        description,
        type: 'array',
        of: [
            defineArrayMember({
                type: 'block',
                styles: [{ title: 'Normal', value: 'normal' }],
                lists: [],
                marks: {
                    decorators: [],
                    annotations: [
                        {
                            name: 'link',
                            title: 'Link',
                            type: 'object',
                            fields: [
                                defineField({
                                    name: 'href',
                                    title: 'Address',
                                    type: 'url',
                                    validation: (rule) => rule.required().custom(websiteNotLibrary),
                                }),
                            ],
                        },
                    ],
                },
            }),
        ],
        validation: (rule) =>
            rule.required().custom((blocks: unknown[] | undefined) => {
                const words = (blocks ?? [])
                    .flatMap(
                        (block) => (block as { children?: { text?: string }[] }).children ?? [],
                    )
                    .map((child) => child.text ?? '')
                    .join('');

                if (words.trim() === '') {
                    return 'Write the text.';
                }

                const length = textLength(blocks);

                return length > max
                    ? `The text is ${length} characters long. ${place} holds ${max}.`
                    : true;
            }),
    });
