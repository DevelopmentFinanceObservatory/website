import { defineConfig } from 'sanity';
import { defineDocuments, presentationTool } from 'sanity/presentation';
import { structureTool } from 'sanity/structure';

import { schemaTypes, SINGLETONS } from './schemaTypes';

// The Studio has no default project or dataset, since one that guessed
// would let editors publish to a dataset the site does not read.
const projectId = process.env.SANITY_STUDIO_PROJECT_ID;
const dataset = process.env.SANITY_STUDIO_DATASET;

if (!projectId || !dataset) {
    throw new Error('Set SANITY_STUDIO_PROJECT_ID and SANITY_STUDIO_DATASET (cms/.env.example).');
}

// The site the Presentation tool shows beside a document, such as
// http://localhost:3000. A Studio built without it has no Presentation tool.
const previewUrl = process.env.SANITY_STUDIO_PREVIEW_URL;

const singletonTypes = new Set<string>(SINGLETONS.map(({ type }) => type));

// The document each page of the site shows, which the Presentation tool opens
// beside the page. The menus and the site settings are on every page.
const PAGE_DOCUMENTS = defineDocuments([
    { route: '/', type: 'homePage' },
    { route: '/about', type: 'aboutPage' },
    { route: '/about/publications', type: 'publicationsPage' },
    { route: '/ai-policy', type: 'aiPolicyPage' },
    { route: '/data', type: 'dataPage' },
    { route: '/data/sources', type: 'sourcesPage' },
    { route: '/data/roadmap', type: 'roadmapPage' },
    { route: ['/library', '/library/:slug'], type: 'libraryPage' },
    { route: ['/studio', '/studio/:id'], type: 'studioPage' },
]);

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
                        // A collection, which an editor adds to and deletes from.
                        S.documentTypeListItem('publication').title('Publications'),
                    ]),
        }),
        // The site in draft mode beside the document (docs/design/cms.md,
        // decision 10). The tool writes a secret into the dataset, which
        // /api/cms/preview checks before it turns draft mode on.
        ...(previewUrl
            ? [
                  presentationTool({
                      previewUrl: {
                          initial: previewUrl,
                          previewMode: { enable: '/api/cms/preview', shareAccess: false },
                      },
                      resolve: { mainDocuments: PAGE_DOCUMENTS },
                  }),
              ]
            : []),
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
