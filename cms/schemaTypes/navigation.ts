import { defineArrayMember, defineField, defineType } from 'sanity';

import { filled, isLibraryHref, LIMITS, sitePage, website } from './limits';
import { linkAddressInput } from './pageInput';

type LinkValue = { kind?: string; href?: string; label?: string; header?: boolean };
type GroupValue = { header?: boolean; docs?: boolean; links?: LinkValue[] };

/** A link's address by its kind, as the site reads it. A link outside a
 *  group cannot lead to the Library, which only the footer's groups gate. */
const address = (
    href: string | undefined,
    kind: string | undefined,
    inGroup: boolean,
): true | string => {
    if (kind === 'contact') {
        return true;
    }

    if (!href) {
        return 'Write the address.';
    }

    if (kind === 'url') {
        const valid = website(href);

        if (valid !== true) {
            return valid;
        }
    } else if (sitePage(href) === null) {
        return 'Pick a page of the site from the list.';
    }

    return inGroup || !isLibraryHref(href.trim())
        ? true
        : 'A link to the Library belongs in a group, where it shows only while the Library is open.';
};

/** The fields of a link. A link inside a group can also show in the header. */
const linkFields = (inGroup: boolean, maxLabel: number) => [
    defineField({
        name: 'label',
        title: 'Label',
        type: 'string',
        validation: (rule) => rule.required().max(maxLabel).custom(filled),
    }),
    defineField({
        name: 'kind',
        title: 'Leads to',
        type: 'string',
        options: {
            list: [
                { title: 'A page of the site', value: 'page' },
                { title: 'Another website', value: 'url' },
                { title: 'The contact email (Site settings)', value: 'contact' },
            ],
            layout: 'radio',
        },
        initialValue: 'page',
        validation: (rule) => rule.required(),
    }),
    defineField({
        name: 'href',
        title: 'Address',
        description:
            'A page of the site, picked from the list, or the full https:// address of another website.',
        type: 'string',
        components: { input: linkAddressInput(inGroup) },
        hidden: ({ parent }) => (parent as LinkValue | undefined)?.kind === 'contact',
        validation: (rule) =>
            rule.custom((href, context) =>
                address(href, (context.parent as LinkValue).kind, inGroup),
            ),
    }),
    ...(inGroup
        ? [
              defineField({
                  name: 'header',
                  title: 'Show in the header menu',
                  description:
                      'Only in a group that is a header menu. Library shows in the footer only.',
                  type: 'boolean',
                  initialValue: false,
              }),
          ]
        : []),
];

const link = (inGroup: boolean, maxLabel: number = LIMITS.navLabel) =>
    defineArrayMember({
        type: 'object',
        name: inGroup ? 'groupLink' : 'navLink',
        title: 'Link',
        fields: linkFields(inGroup, maxLabel),
        preview: {
            select: { title: 'label', kind: 'kind', href: 'href' },
            // A contact link keeps the address typed before its kind changed.
            prepare: ({ title, kind, href }) => ({
                title,
                subtitle: kind === 'contact' ? 'The contact email' : href,
            }),
        },
    });

export const navigation = defineType({
    name: 'navigation',
    title: 'Navigation',
    type: 'document',
    fields: [
        defineField({
            name: 'groups',
            title: 'Groups',
            description: `Each group is a column of the footer. Up to ${LIMITS.headerGroups} of them are also menus in the header.`,
            type: 'array',
            of: [
                defineArrayMember({
                    type: 'object',
                    name: 'navGroup',
                    title: 'Group',
                    fields: [
                        defineField({
                            name: 'label',
                            title: 'Label',
                            type: 'string',
                            validation: (rule) =>
                                rule.required().max(LIMITS.headerLabel).custom(filled),
                        }),
                        defineField({
                            name: 'header',
                            title: 'Show as a menu in the header',
                            type: 'boolean',
                            initialValue: false,
                        }),
                        defineField({
                            name: 'docs',
                            title: 'List the documentation',
                            description:
                                'The links of this group are then the areas of the documentation and its Connect page, which the website sets.',
                            type: 'boolean',
                            initialValue: false,
                        }),
                        defineField({
                            name: 'links',
                            title: 'Links',
                            type: 'array',
                            of: [link(true)],
                            hidden: ({ parent }) =>
                                (parent as GroupValue | undefined)?.docs === true,
                            validation: (rule) =>
                                rule.max(LIMITS.navLinks).custom((links, context) => {
                                    const group = context.parent as GroupValue;

                                    if (group.docs) {
                                        return true;
                                    }

                                    const all = (links ?? []) as LinkValue[];

                                    if (all.length === 0) {
                                        return 'Add a link.';
                                    }

                                    // The header skips Library links, so a
                                    // header group needs another one.
                                    // As the site reads a link: a contact
                                    // link has no address, and an address is
                                    // read trimmed.
                                    return !group.header ||
                                        all.some(
                                            (entry) =>
                                                entry.header &&
                                                (entry.kind === 'contact' ||
                                                    !(
                                                        entry.href &&
                                                        isLibraryHref(entry.href.trim())
                                                    )),
                                        )
                                        ? true
                                        : 'Mark one link to show in the header menu, or take the group out of the header.';
                                }),
                        }),
                    ],
                    preview: { select: { title: 'label' } },
                }),
            ],
            validation: (rule) =>
                rule
                    .required()
                    .min(1)
                    .max(LIMITS.navGroups)
                    .custom((groups: GroupValue[] | undefined) =>
                        (groups ?? []).filter((group) => group.header).length > LIMITS.headerGroups
                            ? `The header holds ${LIMITS.headerGroups} menus.`
                            : true,
                    ),
        }),
        defineField({
            name: 'headerButtons',
            title: 'Header buttons',
            description: 'The buttons beside the account icon. The last one carries the arrow.',
            type: 'array',
            of: [link(false, LIMITS.headerLabel)],
            validation: (rule) => rule.required().min(1).max(LIMITS.headerButtons),
        }),
        defineField({
            name: 'legalLinks',
            title: 'Legal links',
            description: 'The bottom row of the footer, before "Privacy settings".',
            type: 'array',
            of: [link(false)],
            validation: (rule) => rule.required().min(1).max(LIMITS.legalLinks),
        }),
    ],
    preview: { prepare: () => ({ title: 'Navigation' }) },
});
