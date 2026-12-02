import { defineField, defineType } from 'sanity';

/** The home page, which is one document made of modules (./modules). */
export const homePage = defineType({
    name: 'homePage',
    title: 'Home page',
    type: 'document',
    fields: [
        // Sanity checks a module's own fields only once the module has a
        // value, so each module is required here.
        defineField({
            name: 'hero',
            title: 'Hero',
            type: 'hero',
            validation: (rule) => rule.required(),
        }),
        defineField({
            name: 'seo',
            title: 'Search and link previews',
            type: 'seo',
            validation: (rule) => rule.required(),
        }),
    ],
    preview: { prepare: () => ({ title: 'Home page' }) },
});
