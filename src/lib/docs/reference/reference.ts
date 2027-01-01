import type * as PageTree from 'fumadocs-core/page-tree';
import { loader } from 'fumadocs-core/source';
import { createOpenAPI } from 'fumadocs-openapi/server';
import type { Document } from 'fumadocs-openapi';

import { asRecord } from '../../asRecord.ts';
import { isDocument, operationDocument, type OpenApiDocument } from '../../proxy/openapi.ts';
import { SITE_ORIGIN } from '../../site.ts';

/**
 * One page per operation of the site's published OpenAPI document, at
 * /docs/reference/api/<surface>/<operation>. No Next.js or server-only imports, so `node --test`
 * loads it.
 */

export const API_REFERENCE_PATH = 'reference/api';
export const API_REFERENCE_URL = `/docs/${API_REFERENCE_PATH}`;

export const API_REFERENCE_TITLE = 'API reference';

export const API_REFERENCE_DESCRIPTION = "The HTTP API's operations by surface.";

/** Covers the pages, twins, sidebar entry, search results, sitemap and llms.txt entries, and the
 *  Try-it proxy. */
export const apiReferenceServed = (env: Readonly<Record<string, string | undefined>>): boolean =>
    env.DOCS_API_REFERENCE?.trim().toLowerCase() === 'on';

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

export const movedOperation = (slugs: readonly string[]): string | undefined => {
    const key = slugs.join('/');

    return Object.hasOwn(MOVED, key) ? `${API_REFERENCE_URL}/${MOVED[key]}` : undefined;
};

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

export type ApiSurface = { name: string; operations: ApiOperation[] };

export type ApiReference = {
    document: OpenApiDocument;
    source: ApiReferenceSource;
    operations: ApiOperation[];
    surfaces: ApiSurface[];
    folder: PageTree.Folder;
};

const referenceSource = async (document: OpenApiDocument, proxyUrl: string) => {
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
            // Two operations of a surface with one slug are told apart by method.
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

// Fumadocs' title falls back to the operationId, which reads as code.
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

const operationOf = (page: ApiReferencePage): { path: string; method: string } | undefined => {
    const [item] = page.data.getOpenAPIPageProps().operations ?? [];

    return item && { path: item.path, method: item.method };
};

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
 * `proxyUrl` is the playground's route. A document with a `$ref` outside itself is refused, since
 * Fumadocs' bundler fetches a URL `$ref` and reads a file `$ref`, with no timeout.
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
 * `origin` is the site's origin as the request names it. /openapi.json names no server, and
 * Fumadocs would then show `https://example.com` in the code samples.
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

const REF_PREFIX = '#/';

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

export const operationAt = (
    reference: ApiReference,
    slugs: readonly string[],
): ApiOperation | undefined => {
    const url = [API_REFERENCE_URL, ...slugs].join('/');

    return reference.operations.find((operation) => operation.url === url);
};

export const referenceSlugs = (slugs: readonly string[]): string[] | undefined => {
    const prefix = API_REFERENCE_PATH.split('/');

    return prefix.every((part, index) => slugs[index] === part)
        ? slugs.slice(prefix.length)
        : undefined;
};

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
