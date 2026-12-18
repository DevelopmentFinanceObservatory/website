import { defineConfig } from 'sanity';
import { structureTool } from 'sanity/structure';

import { schemaTypes, SINGLETONS } from './schemaTypes';

// The Studio has no default project or dataset: one that guessed would let
// editors publish to a dataset the site does not read.
const projectId = process.env.SANITY_STUDIO_PROJECT_ID;
const dataset = process.env.SANITY_STUDIO_DATASET;

if (!projectId || !dataset) {
    throw new Error('Set SANITY_STUDIO_PROJECT_ID and SANITY_STUDIO_DATASET (cms/.env.example).');
}

const singletonTypes = new Set<string>(SINGLETONS.map(({ type }) => type));

// A singleton is one document with a fixed id, which the site reads by that
// id. These are the actions that would leave it without the document or with
// a second one.
const REFUSED_ACTIONS = new Set(['duplicate', 'delete', 'unpublish']);

export default defineConfig({
    name: 'dfo',
    // The navbar names any dataset other than the live site's.
    title:
        dataset === 'production'
            ? 'Development Finance Observatory'
            : `Development Finance Observatory (${dataset})`,
    projectId,
    dataset,
    plugins: [
        structureTool({
            structure: (S) =>
                S.list()
                    .title('Content')
                    .items([
                        ...SINGLETONS.map(({ type, title }) =>
                            S.listItem()
                                .title(title)
                                .id(type)
                                .child(S.document().schemaType(type).documentId(type)),
                        ),
                        S.divider(),
                        // The collections, which an editor adds to and deletes from.
                        S.documentTypeListItem('partner').title('Funders'),
                        S.documentTypeListItem('publication').title('Publications'),
                    ]),
        }),
    ],
    schema: {
        types: schemaTypes,
        // Keeps the singletons out of the "new document" menu.
        templates: (templates) =>
            templates.filter(({ schemaType }) => !singletonTypes.has(schemaType)),
    },
    document: {
        actions: (actions, { schemaType }) =>
            singletonTypes.has(schemaType)
                ? actions.filter(({ action }) => !action || !REFUSED_ACTIONS.has(action))
                : actions,
    },
});
