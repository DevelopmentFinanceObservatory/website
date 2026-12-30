import { asRecord } from '../asRecord.ts';

/**
 * The site's /openapi.json (src/app/openapi.json): dfo-apis's `/v2` contract
 * (`GET /v2/openapi.json`), cut to what a client can call on this host. Kept
 * apart from the route so `node --test` can load it.
 *
 * The site serves `/v2/*` and the citation links `/v/*` at dfo-apis's own
 * paths, so those keep their addresses and every other path is dropped, the
 * first-party `/internal/*` among them. The component schemas only those paths
 * used go with them. The document carries no `servers`, so a client generated
 * from it calls the host that served it, whichever environment that is. It
 * declares the optional API key as a security scheme (bearer and X-API-Key),
 * and as the document's `security` when dfo-apis's own sets none.
 */

// dfo-apis deploys on its own schedule, so a cached copy goes stale in
// minutes. Private, since forward() adds the caller's own X-RateLimit-*
// headers to a counted call.
export const OPENAPI_CACHE_CONTROL = 'private, max-age=300';

// The paths the site serves, each at the same address as dfo-apis.
const PUBLIC_PATH = /^\/v2?(?:\/|$)/;

const SCHEMA_REF = '#/components/schemas/';
const JSON_TYPE = /^application\/json\s*(?:;|$)/i;

type JsonObject = Record<string, unknown>;

export type OpenApiDocument = JsonObject & {
    paths: JsonObject;
    components?: JsonObject & { schemas?: JsonObject };
};

export const isDocument = (value: unknown): value is OpenApiDocument => {
    const document = asRecord(value);

    return (
        document !== undefined &&
        asRecord(document.paths) !== undefined &&
        (document.components === undefined || asRecord(document.components) !== undefined)
    );
};

// A $ref's schema name: a URI fragment holding a JSON pointer (RFC 6901). A
// fragment that does not decode stays as it is, and so names no schema.
const schemaName = (ref: string): string => {
    const pointer = ref.slice(SCHEMA_REF.length);

    try {
        return decodeURIComponent(pointer).replaceAll('~1', '/').replaceAll('~0', '~');
    } catch {
        return pointer;
    }
};

// Add to `found` every schema `node` refers to, directly or through the
// schemas it reaches.
const collectSchemas = (node: unknown, schemas: JsonObject, found: Set<string>): void => {
    if (Array.isArray(node)) {
        for (const item of node) {
            collectSchemas(item, schemas, found);
        }
    } else {
        for (const [key, value] of Object.entries(asRecord(node) ?? {})) {
            if (key === '$ref' && typeof value === 'string' && value.startsWith(SCHEMA_REF)) {
                const name = schemaName(value);

                if (!found.has(name)) {
                    found.add(name);
                    collectSchemas(schemas[name], schemas, found);
                }
            } else {
                collectSchemas(value, schemas, found);
            }
        }
    }
};

// The schemas `root` reaches. A $ref that names no schema means the walk
// misread the document, so all are kept.
const keptSchemas = (schemas: JsonObject, root: unknown): JsonObject => {
    const found = new Set<string>();

    collectSchemas(root, schemas, found);

    if ([...found].some((name) => !Object.hasOwn(schemas, name))) {
        return schemas;
    }

    return Object.fromEntries(Object.entries(schemas).filter(([name]) => found.has(name)));
};

// `document`'s component schemas cut to those the rest of `document` reaches.
const withKeptSchemas = (document: OpenApiDocument): OpenApiDocument => {
    if (!document.components?.schemas) {
        return document;
    }

    const { schemas, ...others } = document.components;

    return {
        ...document,
        components: {
            ...document.components,
            // Every member the document keeps counts as a root (the paths,
            // webhooks, the other components), whatever dfo-apis adds later.
            schemas: keptSchemas(schemas, { ...document, components: others }),
        },
    };
};

// How a call names its API key (src/lib/proxy/apiKey). A key is optional, so
// the document's `security` leads with the empty requirement.
const KEY_SECURITY_SCHEMES = {
    ApiKeyBearer: {
        type: 'http',
        scheme: 'bearer',
        description:
            'An optional API key, `dfo_k_…`, as `Authorization: Bearer <key>`. Calls without a key are counted by address; a call with a valid key is counted against its account, and one with an invalid key is refused with 401.',
    },
    ApiKeyHeader: {
        type: 'apiKey',
        in: 'header',
        name: 'X-API-Key',
        description: 'The same optional API key, as `X-API-Key: <key>`.',
    },
} as const;

/** dfo-apis's OpenAPI document as the site publishes it. */
export const publicOpenApi = (document: OpenApiDocument): OpenApiDocument => {
    const out: OpenApiDocument = {
        ...document,
        paths: Object.fromEntries(
            Object.entries(document.paths).filter(([path]) => PUBLIC_PATH.test(path)),
        ),
    };

    // An upstream `servers` names dfo-apis's host, and a relative "/" leads
    // some generators to `//v2/...`.
    delete out.servers;

    out.components = withKeptSchemas(out).components;
    out.components = {
        ...out.components,
        securitySchemes: {
            ...asRecord(out.components?.securitySchemes),
            ...KEY_SECURITY_SCHEMES,
        },
    };
    out.security ??= [{}, { ApiKeyBearer: [] }, { ApiKeyHeader: [] }];

    return out;
};

// The keys of a path item that hold an operation (OpenAPI 3.2 adds `query`).
const OPERATION_KEYS = new Set([
    'get',
    'put',
    'post',
    'delete',
    'options',
    'head',
    'patch',
    'trace',
    'query',
]);

/**
 * `document` cut to the operation `method` at `path`: that path item with its
 * shared members and only that operation, no webhooks, and the component
 * schemas it reaches. A docs API reference page carries this in its props
 * instead of the whole document (about 700 KB).
 */
export const operationDocument = (
    document: OpenApiDocument,
    path: string,
    method: string,
): OpenApiDocument => {
    const item = asRecord(document.paths[path]) ?? {};
    const shared = Object.fromEntries(
        Object.entries(item).filter(([key]) => !OPERATION_KEYS.has(key)),
    );
    const out: OpenApiDocument = {
        ...document,
        paths: { [path]: { ...shared, [method]: item[method] } },
    };

    delete out.webhooks;

    return withKeptSchemas(out);
};

/**
 * The response forward() relays for /openapi.json: a 200 JSON document
 * rewritten by publicOpenApi with OPENAPI_CACHE_CONTROL, and anything else
 * (an error, a body that is not an OpenAPI document) as the upstream sent it.
 */
export const rewriteOpenApi = async (upstream: Response): Promise<Response> => {
    if (upstream.status !== 200 || !JSON_TYPE.test(upstream.headers.get('content-type') ?? '')) {
        return upstream;
    }

    const body = await upstream.arrayBuffer();
    let document: unknown;

    try {
        document = JSON.parse(new TextDecoder().decode(body));
    } catch {
        document = undefined;
    }

    if (!isDocument(document)) {
        return new Response(body, { status: upstream.status, headers: upstream.headers });
    }

    const headers = new Headers(upstream.headers);

    headers.delete('content-length');
    headers.delete('content-encoding');

    headers.set('cache-control', OPENAPI_CACHE_CONTROL);

    return Response.json(publicOpenApi(document), { status: 200, headers });
};
