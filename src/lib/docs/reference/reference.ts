import type * as PageTree from 'fumadocs-core/page-tree';
import { loader } from 'fumadocs-core/source';
import { createOpenAPI } from 'fumadocs-openapi/server';
import type { Document } from 'fumadocs-openapi';

import { asRecord } from '../../asRecord.ts';
import { isDocument, operationDocument, type OpenApiDocument } from '../../proxy/openapi.ts';
import { SITE_ORIGIN } from '../../site.ts';

/**
 * The docs API reference: one page per operation of the site's published
 * OpenAPI document (src/lib/proxy/openapi's publicOpenApi), at
 * /docs/reference/api/<surface>/<operation>. The surface is the operation's
 * first tag (answers, datasets, versions), and the operation's slug is its
 * operationId without the surface's prefix, with hyphens: `getDataset` is
 * /docs/reference/api/datasets/get-dataset. The addresses of the v1
 * operations' pages redirect to their successors (movedOperation).
 * Fumadocs OpenAPI builds the pages and their tree from the document under
 * a Fumadocs loader; this module adds the sidebar group, the Markdown twins
 * and the llms.txt entries. No Next.js or server-only imports, so
 * `node --test` loads it.
 */

/** Where the reference pages live, under /docs. */
export const API_REFERENCE_PATH = 'reference/api';
export const API_REFERENCE_URL = `/docs/${API_REFERENCE_PATH}`;

/** The index page's title, at API_REFERENCE_URL. */
export const API_REFERENCE_TITLE = 'API reference';

/** The index page's description: its lede, its meta description, and its
 *  entry's line on the Reference tab's landing list. */
export const API_REFERENCE_DESCRIPTION = "The HTTP API's operations by surface.";

/** Whether the API reference is served (its pages, twins, sidebar entry,
 *  search results, sitemap and llms.txt entries, and the Try-it proxy): while
 *  DOCS_API_REFERENCE is `on`. */
export const apiReferenceServed = (env: Readonly<Record<string, string | undefined>>): boolean =>
    env.DOCS_API_REFERENCE?.trim().toLowerCase() === 'on';

/** The id the reference gives the document in Fumadocs OpenAPI. */
const DOCUMENT_ID = 'dfo';

const slug = (text: string): string =>
    text
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '');

const surfaceOf = (operation: Record<string, unknown> | undefined): string | undefined => {
    const tags = operation?.tags;

    return Array.isArray(tags) && typeof tags[0] === 'string' ? tags[0] : undefined;
};

/** An operation's page slug: its operationId less its surface's prefix, or its method and path. */
export const operationSlug = (
    operation: Record<string, unknown> | undefined,
    method: string,
    path: string,
): string => {
    const surface = surfaceOf(operation);
    const id = typeof operation?.operationId === 'string' ? operation.operationId : undefined;

    if (id) {
        const prefix = surface ? `${slug(surface)}-` : '';
        const name = slug(id.replace(/([a-z0-9])([A-Z])/g, '$1-$2'));

        return (prefix && name.startsWith(prefix) && name.slice(prefix.length)) || name;
    }

    return slug(`${method} ${path}`);
};

// The v1 operations' pages, each by the page of the /v2 operation that does its work
// (route-tombstones.json names the same successors).
const MOVED: Readonly<Record<string, string>> = {
    'search/resolve': 'answers/resolve-question',
    'search/get-capabilities': 'service/get-service',
    'search/get-json-schema': 'service/get-open-api',
    'datasets/get-capabilities': 'service/get-service',
    'datasets/get-json-schema': 'service/get-open-api',
    'datasets/get-definition': 'datasets/get-dataset',
    'datasets/get-definition-options': 'datasets/get-dataset-options',
    'datasets/register': 'datasets/post-dataset',
    'datasets/mint': 'versions/request-version',
    'datasets/get-operation': 'jobs/get-job',
    'datasets/list-versions': 'versions/list-versions',
    'datasets/get-snapshot': 'versions/get-version',
    'datasets/get-version-file': 'versions/get-data',
    'datasets/get-observations': 'versions/get-data',
    'graph/get-capabilities': 'service/get-service',
    'graph/get-json-schema': 'service/get-open-api',
    'graph/get-node': 'nodes/get-node-detail',
    'graph/get-documentation': 'nodes/get-node-detail',
    'graph/list-members': 'nodes/get-node-members',
    'graph/get-nodes': 'nodes/get-nodes',
    'graph/list-sources': 'nodes/get-nodes',
    'graph/list-variables': 'nodes/get-nodes',
    'graph/resolve': 'nodes/get-nodes',
    'presentation/get-capabilities': 'service/get-service',
    'presentation/create-component': 'components/create-component',
    'presentation/read-component': 'components/get-component',
    'presentation/revise-component': 'components/revise-component',
};

/** The address of the page that replaces the v1 operation's page at `slugs`
 *  below /docs/reference/api, if one does. */
export const movedOperation = (slugs: readonly string[]): string | undefined => {
    const key = slugs.join('/');

    return Object.hasOwn(MOVED, key) ? `${API_REFERENCE_URL}/${MOVED[key]}` : undefined;
};

/** One operation's page, as the twins and llms.txt list it. */
export type ApiOperation = {
    url: string;
    slugs: string[];
    title: string;
    description: string | undefined;
    surface: string;
    method: string;
    path: string;
};

export type ApiReferenceSource = Awaited<ReturnType<typeof referenceSource>>;
export type ApiReferencePage = NonNullable<ReturnType<ApiReferenceSource['getPage']>>;

/** One surface of the API (an operation's first tag) with its operations. */
export type ApiSurface = { name: string; operations: ApiOperation[] };

export type ApiReference = {
    document: OpenApiDocument;
    source: ApiReferenceSource;
    /** Every operation's page, in the order of the sidebar. */
    operations: ApiOperation[];
    /** The surfaces in the order of the sidebar, each with its operations. */
    surfaces: ApiSurface[];
    /** The sidebar group: an "API" folder holding one folder per surface. */
    folder: PageTree.Folder;
};

const referenceSource = async (document: OpenApiDocument, proxyUrl: string) => {
    // The site's own document, so its $refs name only its own components.
    const openapi = createOpenAPI({
        input: { [DOCUMENT_ID]: () => document as Document },
        proxyUrl,
    });
    const taken = new Set<string>();
    const files = await openapi.staticSource({
        per: 'operation',
        groupBy: 'tag',
        meta: true,
        name(output) {
            if (output.type !== 'operation') {
                return slug(output.item.name);
            }

            const { path, method } = output.item;
            const operation = asRecord(asRecord(document.paths[path])?.[method]);
            const base = operationSlug(operation, method, path);
            const key = `${surfaceOf(operation) ?? ''}/${base}`;
            // Two operations of a surface with one slug keep apart by method.
            const name = taken.has(key) ? `${base}-${method}` : base;

            taken.add(key);

            return name;
        },
    });

    return loader({
        source: files,
        baseUrl: API_REFERENCE_URL,
        plugins: [openapi.loaderPlugin()],
    });
};

// The tree's nodes with their ids under API_REFERENCE_PATH, so the docs tabs
// (src/lib/docs/layout/tabs) place each surface folder in the Reference tab.
// A page's name is its title (`titles`, by URL).
const underReference = (node: PageTree.Node, titles: Map<string, string>): PageTree.Node => {
    const $id = node.$id === undefined ? undefined : `${API_REFERENCE_PATH}/${node.$id}`;

    if (node.type === 'folder') {
        return {
            ...node,
            $id,
            children: node.children.map((child) => underReference(child, titles)),
            index: node.index && { ...node.index, $id: node.index.$id && $id },
        };
    }

    if (node.type === 'page') {
        return { ...node, $id, name: titles.get(node.url) ?? node.name };
    }

    return { ...node, $id };
};

const text = (value: unknown): string | undefined =>
    typeof value === 'string' && value.trim() ? value.trim() : undefined;

/**
 * A page's title: the operation's summary, else its path item's, else its
 * method and path. Fumadocs' own title falls back to the operationId, which
 * reads as code (`Datasets Get Definition`).
 */
export const pageTitle = (page: ApiReferencePage): string => {
    const props = page.data.getOpenAPIPageProps();
    const [item] = props.operations ?? [];

    if (!item) {
        return page.data.title || page.url;
    }

    const pathItem = asRecord(asRecord(asRecord(props.payload.bundled)?.paths)?.[item.path]);

    return (
        text(asRecord(pathItem?.[item.method])?.summary) ??
        text(pathItem?.summary) ??
        `${item.method.toUpperCase()} ${item.path}`
    );
};

/** The page's operation, from its Fumadocs OpenAPI props. */
const operationOf = (page: ApiReferencePage): { path: string; method: string } | undefined => {
    const [item] = page.data.getOpenAPIPageProps().operations ?? [];

    return item && { path: item.path, method: item.method };
};

/** The first `$ref` in `node` that names anything outside its document. */
export const outsideRef = (node: unknown): string | undefined => {
    if (Array.isArray(node)) {
        for (const item of node) {
            const found = outsideRef(item);

            if (found !== undefined) {
                return found;
            }
        }

        return undefined;
    }

    const record = asRecord(node);

    if (!record) {
        return undefined;
    }

    if ('$ref' in record) {
        const ref = record.$ref;

        if (typeof ref !== 'string' || !ref.startsWith(REF_PREFIX)) {
            return String(ref);
        }
    }

    for (const value of Object.values(record)) {
        const found = outsideRef(value);

        if (found !== undefined) {
            return found;
        }
    }

    return undefined;
};

/**
 * The API reference of `document`, the site's published OpenAPI document.
 * `proxyUrl` is the playground's route. A document with a `$ref` outside
 * itself is refused before Fumadocs OpenAPI sees it, since its bundler
 * fetches a URL `$ref` and reads a file `$ref`, with no timeout.
 */
export const buildApiReference = async (
    document: OpenApiDocument,
    proxyUrl: string,
): Promise<ApiReference> => {
    const outside = outsideRef(document);

    if (outside !== undefined) {
        throw new Error(`the API document has a $ref outside itself: ${outside}`);
    }

    const source = await referenceSource(document, proxyUrl);
    const tree = source.getPageTree();
    const pages = new Map(source.getPages().map((page) => [page.url, page]));
    const operations: ApiOperation[] = [];

    const walk = (nodes: PageTree.Node[]) => {
        for (const node of nodes) {
            if (node.type === 'folder') {
                walk(node.children);
            }

            const page = node.type === 'page' ? pages.get(node.url) : undefined;
            const operation = page && operationOf(page);

            if (page && operation) {
                operations.push({
                    url: page.url,
                    slugs: page.slugs,
                    title: pageTitle(page),
                    description: page.data.description,
                    surface: page.slugs[0] ?? '',
                    ...operation,
                });
            }
        }
    };

    walk(tree.children);

    const titles = new Map(operations.map((operation) => [operation.url, operation.title]));
    const surfaces = tree.children.flatMap((node): ApiSurface[] => {
        if (node.type !== 'folder') {
            return [];
        }

        const urls = new Set(pageUrls(node.children));

        return [
            {
                name: String(node.name),
                operations: operations.filter((operation) => urls.has(operation.url)),
            },
        ];
    });

    return {
        document,
        source,
        operations,
        surfaces,
        folder: {
            type: 'folder',
            $id: API_REFERENCE_PATH,
            name: 'API',
            index: {
                type: 'page',
                name: API_REFERENCE_TITLE,
                description: API_REFERENCE_DESCRIPTION,
                url: API_REFERENCE_URL,
            },
            children: tree.children.map((node) => underReference(node, titles)),
        },
    };
};

const pageUrls = (nodes: PageTree.Node[]): string[] =>
    nodes.flatMap((node) =>
        node.type === 'page' ? [node.url] : node.type === 'folder' ? pageUrls(node.children) : [],
    );

/**
 * The corpus's page tree with the API group in its `reference` folder, after
 * the folder's own pages; at the end of the tree when the corpus has no such
 * folder. `folder` undefined leaves the tree as it is.
 */
export const withApiReference = (
    tree: PageTree.Root,
    folder: PageTree.Folder | undefined,
): PageTree.Root => {
    if (!folder) {
        return tree;
    }

    const parent = API_REFERENCE_PATH.split('/')[0];
    const index = tree.children.findIndex((node) => node.type === 'folder' && node.$id === parent);
    const host = tree.children[index];

    if (host?.type !== 'folder') {
        return { ...tree, children: [...tree.children, folder] };
    }

    const children = tree.children.with(index, {
        ...host,
        children: [...host.children, folder],
    });

    return { ...tree, children };
};

/**
 * The props of the page's `<OpenAPIPage />`, carrying only its own
 * operation's part of the document (operationDocument), addressed to
 * `origin`, the site's origin as the request names it. The site's
 * /openapi.json names no server, which leaves Fumadocs to show
 * `https://example.com` in the server-rendered code samples.
 */
export const pageProps = (page: ApiReferencePage, origin: string) => {
    const props = page.data.getOpenAPIPageProps();
    const operation = operationOf(page);
    const bundled: unknown = props.payload.bundled;

    if (!operation || !isDocument(bundled)) {
        return props;
    }

    const own = operationDocument(bundled, operation.path, operation.method);

    return {
        ...props,
        payload: { ...props.payload, bundled: { ...own, servers: [{ url: origin }] } as Document },
    };
};

/* ---- Markdown twins ---------------------------------------------------- */

const REF_PREFIX = '#/';

// The node a local `$ref` names, followed up to a few hops; the node itself
// when it holds none or the pointer leads nowhere.
const resolved = (
    document: OpenApiDocument,
    node: unknown,
): Record<string, unknown> | undefined => {
    let current = asRecord(node);

    for (let hop = 0; hop < 5 && typeof current?.$ref === 'string'; hop++) {
        const ref = current.$ref;

        if (!ref.startsWith(REF_PREFIX)) {
            break;
        }

        let target: unknown = document;

        for (const part of ref.slice(REF_PREFIX.length).split('/')) {
            target = asRecord(target)?.[part.replaceAll('~1', '/').replaceAll('~0', '~')];
        }

        if (asRecord(target) === undefined) {
            break;
        }

        current = asRecord(target);
    }

    return current;
};

// A schema's name, or its type.
const schemaLabel = (schema: unknown): string => {
    const record = asRecord(schema);

    if (!record) {
        return 'any';
    }

    if (typeof record.$ref === 'string') {
        return record.$ref.split('/').at(-1) ?? record.$ref;
    }

    if (record.type === 'array') {
        return `${schemaLabel(record.items)}[]`;
    }

    for (const key of ['anyOf', 'oneOf', 'allOf'] as const) {
        const options = record[key];

        if (Array.isArray(options)) {
            return options.map(schemaLabel).join(key === 'allOf' ? ' & ' : ' | ');
        }
    }

    if (Array.isArray(record.type)) {
        return record.type.join(' | ');
    }

    return typeof record.type === 'string' ? record.type : 'object';
};

const cell = (text: unknown): string =>
    typeof text === 'string' ? text.replace(/\s+/g, ' ').replaceAll('|', '\\|').trim() : '';

const contentLines = (content: unknown): string[] =>
    Object.entries(asRecord(content) ?? {}).map(
        ([mediaType, media]) => `\`${mediaType}\`: \`${schemaLabel(asRecord(media)?.schema)}\``,
    );

/** The Markdown twin of an operation's page: its method and path, prose, parameters, body and responses. */
export const operationTwin = (document: OpenApiDocument, operation: ApiOperation): string => {
    const item = asRecord(document.paths[operation.path]);
    const op = asRecord(item?.[operation.method]) ?? {};
    const listed: unknown[] = [
        ...(Array.isArray(item?.parameters) ? item.parameters : []),
        ...(Array.isArray(op.parameters) ? op.parameters : []),
    ];
    const parameters = listed.flatMap((parameter): Record<string, unknown>[] => {
        const found = resolved(document, parameter);

        return found ? [found] : [];
    });
    const body = resolved(document, op.requestBody);
    const responses = Object.entries(asRecord(op.responses) ?? {});
    const description = typeof op.description === 'string' ? op.description.trim() : '';
    const out = [`# ${operation.title}`, `\`${operation.method.toUpperCase()} ${operation.path}\``];

    if (description) {
        out.push(description);
    }

    if (parameters.length > 0) {
        out.push(
            [
                '## Parameters',
                '',
                '| Name | In | Required | Type | Description |',
                '| --- | --- | --- | --- | --- |',
                ...parameters.map(
                    (parameter) =>
                        `| \`${cell(parameter.name)}\` | ${cell(parameter.in)} | ${parameter.required === true ? 'yes' : 'no'} | \`${schemaLabel(parameter.schema)}\` | ${cell(parameter.description)} |`,
                ),
            ].join('\n'),
        );
    }

    if (body) {
        out.push(
            [
                '## Request body',
                '',
                ...(typeof body.description === 'string' ? [body.description.trim(), ''] : []),
                ...contentLines(body.content).map((line) =>
                    body.required === true ? `- ${line} (required)` : `- ${line}`,
                ),
            ].join('\n'),
        );
    }

    if (responses.length > 0) {
        out.push(
            [
                '## Responses',
                '',
                ...responses.map(([status, raw]) => {
                    const response = resolved(document, raw);
                    const media = contentLines(response?.content);

                    return `- \`${status}\`: ${cell(response?.description) || 'No description.'}${media.length > 0 ? ` ${media.join('; ')}` : ''}`;
                }),
            ].join('\n'),
        );
    }

    out.push(
        `The request and response schemas are in full in the OpenAPI document at ${SITE_ORIGIN}/openapi.json.`,
    );

    return `${out.join('\n\n')}\n`;
};

/** The operation whose page is at `slugs` below /docs/reference/api. */
export const operationAt = (
    reference: ApiReference,
    slugs: readonly string[],
): ApiOperation | undefined => {
    const url = [API_REFERENCE_URL, ...slugs].join('/');

    return reference.operations.find((operation) => operation.url === url);
};

/**
 * The page path below /docs/reference/api that `slugs` (a path under /docs)
 * names: empty for the index page, undefined outside the API reference.
 */
export const referenceSlugs = (slugs: readonly string[]): string[] | undefined => {
    const prefix = API_REFERENCE_PATH.split('/');

    return prefix.every((part, index) => slugs[index] === part)
        ? slugs.slice(prefix.length)
        : undefined;
};

/** The Markdown twin of the index page: every surface with its operations. */
export const indexTwin = (reference: ApiReference): string => {
    const out = [
        `# ${API_REFERENCE_TITLE}`,
        `The HTTP API's operations by surface. The OpenAPI document is at ${SITE_ORIGIN}/openapi.json.`,
        ...reference.surfaces.map(({ name, operations }) =>
            [
                `## ${name}`,
                '',
                ...operations.map(
                    (operation) =>
                        `- [${operation.title}](${SITE_ORIGIN}${operation.url}.md): \`${operation.method.toUpperCase()} ${operation.path}\``,
                ),
            ].join('\n'),
        ),
    ];

    return `${out.join('\n\n')}\n`;
};
