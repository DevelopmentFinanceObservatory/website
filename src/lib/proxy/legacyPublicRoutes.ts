/** The v1 mirrors the docs playground reaches while they are served. */
export * as datasetDocuments from '../../app/api/v1/datasets/[...path]/route.ts';
export * as datasetMint from '../../app/api/v1/datasets/route.ts';
export * as graph from '../../app/api/v1/graph/[...path]/route.ts';
export * as originalCardRows from '../../app/api/presentation/components/[id]/revisions/[revision]/data/route.ts';
export * as components from '../../app/api/v1/presentation/components/[[...path]]/route.ts';
export * as shares from '../../app/api/v1/presentation/shares/[[...path]]/route.ts';
export * as search from '../../app/api/v1/search/[...path]/route.ts';
