import { defineArrayMember, defineField } from 'sanity';

import { policyListFault, textLength, websiteNotLibrary } from './limits';

/**
 * A field of paragraphs whose words an editor selects to link them, to
 * another website. With `rich`, it also takes headings, bulleted items, bold,
 * and the contact email of the site settings, which the site writes in where
 * the editor places it. The site's readers narrow the blocks to what the
 * field offers (src/lib/cms/content.ts). `place` names where the text shows,
 * for the message past `max` characters.
 */
export const paragraphsField = ({
    name,
    title,
    description,
    max,
    place,
    rich = false,
}: {
    name: string;
    title: string;
    description: string;
    max: number;
    place: string;
    rich?: boolean;
}) =>
    defineField({
        name,
        title,
        description,
        type: 'array',
        of: [
            defineArrayMember({
                type: 'block',
                styles: rich
                    ? [
                          { title: 'Normal', value: 'normal' },
                          { title: 'Heading', value: 'h2' },
                      ]
                    : [{ title: 'Normal', value: 'normal' }],
                lists: rich ? [{ title: 'Bullets', value: 'bullet' }] : [],
                of: rich
                    ? [
                          defineArrayMember({
                              name: 'contactEmail',
                              title: 'Contact email',
                              type: 'object',
                              // Sanity needs a field on an object. The site
                              // writes the contact email in its place.
                              fields: [defineField({ name: 'note', type: 'string', hidden: true })],
                              preview: { prepare: () => ({ title: 'Contact email' }) },
                          }),
                      ]
                    : [],
                marks: {
                    decorators: rich ? [{ title: 'Bold', value: 'strong' }] : [],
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

                const listed = rich
                    ? (blocks ?? []).find(
                          (block) => policyListFault(block as Record<string, unknown>) !== null,
                      )
                    : undefined;

                if (listed) {
                    return {
                        message:
                            'A bullet is Normal text, one level deep. Set its style to Normal and take out its indent.',
                        path: [{ _key: (listed as { _key: string })._key }],
                    };
                }

                const length = textLength(blocks);

                return length > max
                    ? `The text is ${length} characters long. ${place} holds ${max}.`
                    : true;
            }),
    });
