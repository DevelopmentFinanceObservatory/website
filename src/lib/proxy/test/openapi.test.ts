/**
 * `openapi.ts`: the site's /openapi.json keeps the search, datasets, graph
 * and presentation card and share paths under /api/v1 and /codes/* where it is, drops every other path
 * and the schemas only those used, and drops `servers`, so a client calls
 * the host that served it. Anything but a 200 JSON document passes through
 * untouched.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { OPENAPI_CACHE_CONTROL, publicOpenApi, rewriteOpenApi } from '../openapi.ts';

const op = (schema: string) => ({
    get: {
        operationId: `get_${schema}`,
        parameters: [{ name: 'q', in: 'query', schema: { type: 'string' } }],
        responses: {
            200: {
                description: 'OK',
                content: {
                    'application/json': { schema: { $ref: `#/components/schemas/${schema}` } },
                },
            },
        },
    },
});

const DOCUMENT = {
    openapi: '3.1.0',
    info: { title: 'DFO APIs', version: '1' },
    servers: [{ url: 'https://dfo-apis.example' }],
    paths: {
        '/api/search/resolve': op('Resolution'),
        '/api/datasets': op('Manifest'),
        '/api/datasets/{id}/versions': op('Versions'),
        '/api/graph/node/{dcid}': op('Node'),
        '/api/skills/{skill_id}': op('Skill'),
        '/api/presentation/components': op('Manifest'),
        '/api/presentation/shares/{share_id}/slots/{n}/data': op('Manifest'),
        '/api/presentation/frames/{frame_id}': op('Component'),
        '/api/searchlight': op('Skill'),
        '/codes/{code}': op('CodeRegistryEntry'),
    },
    webhooks: { releasePublished: op('ReleaseEvent') },
    components: {
        schemas: {
            Resolution: { properties: { node: { $ref: '#/components/schemas/Node' } } },
            Manifest: { type: 'object' },
            Versions: { type: 'array', items: { $ref: '#/components/schemas/Manifest' } },
            Node: { type: 'object' },
            CodeRegistryEntry: { type: 'object' },
            Skill: { type: 'object' },
            Component: { properties: { skill: { $ref: '#/components/schemas/Skill' } } },
            ReleaseEvent: { properties: { release: { $ref: '#/components/schemas/Release' } } },
            Release: { type: 'object' },
        },
    },
};

test('publicOpenApi: keeps the surfaces under /api/v1 and /codes, and drops the upstream servers', () => {
    const out = publicOpenApi(structuredClone(DOCUMENT));

    assert.equal(Object.hasOwn(out, 'servers'), false);
    assert.deepEqual(out.paths, {
        '/api/v1/search/resolve': DOCUMENT.paths['/api/search/resolve'],
        '/api/v1/datasets': DOCUMENT.paths['/api/datasets'],
        '/api/v1/datasets/{id}/versions': DOCUMENT.paths['/api/datasets/{id}/versions'],
        '/api/v1/graph/node/{dcid}': DOCUMENT.paths['/api/graph/node/{dcid}'],
        '/api/v1/presentation/components': DOCUMENT.paths['/api/presentation/components'],
        '/api/v1/presentation/shares/{share_id}/slots/{n}/data':
            DOCUMENT.paths['/api/presentation/shares/{share_id}/slots/{n}/data'],
        '/codes/{code}': DOCUMENT.paths['/codes/{code}'],
    });
    assert.deepEqual(out.info, DOCUMENT.info);
});

test('publicOpenApi: keeps the schemas the kept paths and webhooks reach, through other schemas too', () => {
    const out = publicOpenApi(structuredClone(DOCUMENT));

    assert.deepEqual(out.webhooks, DOCUMENT.webhooks);
    assert.deepEqual(Object.keys(out.components?.schemas ?? {}).sort(), [
        'CodeRegistryEntry',
        'Manifest',
        'Node',
        'Release',
        'ReleaseEvent',
        'Resolution',
        'Versions',
    ]);
});

test('publicOpenApi: declares the optional API key as bearer and X-API-Key', () => {
    const out = publicOpenApi(structuredClone(DOCUMENT));

    const schemes = (document: typeof out) =>
        (document.components as { securitySchemes?: Record<string, unknown> }).securitySchemes;

    assert.deepEqual(Object.keys(schemes(out) ?? {}), ['ApiKeyBearer', 'ApiKeyHeader']);
    const { description, ...header } = schemes(out)?.ApiKeyHeader as Record<string, unknown>;

    assert.deepEqual(header, { type: 'apiKey', in: 'header', name: 'X-API-Key' });
    assert.equal(typeof description, 'string');
    // Optional: the empty requirement comes first.
    assert.deepEqual(out.security, [{}, { ApiKeyBearer: [] }, { ApiKeyHeader: [] }]);
    // The document's own schemes and security stay.
    const own: Record<string, unknown> & typeof DOCUMENT = structuredClone(DOCUMENT);

    Object.assign(own.components, { securitySchemes: { Mine: { type: 'http', scheme: 'basic' } } });
    own.security = [{ Mine: [] }];

    const kept = publicOpenApi(own as typeof DOCUMENT);

    assert.deepEqual(Object.keys(schemes(kept as typeof out) ?? {}), [
        'Mine',
        'ApiKeyBearer',
        'ApiKeyHeader',
    ]);
    assert.deepEqual(kept.security, [{ Mine: [] }]);
});

test('publicOpenApi: keeps every schema when a $ref names one the document lacks', () => {
    const document = structuredClone(DOCUMENT);

    document.paths['/api/graph/node/{dcid}'] = op('Missing');

    assert.deepEqual(
        Object.keys(publicOpenApi(document).components?.schemas ?? {}),
        Object.keys(DOCUMENT.components.schemas),
    );
});

const MENTIONS: [name: string, prose: string, expected: string][] = [
    [
        'operation description',
        'Call `POST /api/presentation/components` first.',
        'Call `POST /api/v1/presentation/components` first.',
    ],
    ['end of a sentence', 'See GET /api/graph/node/{id}.', 'See GET /api/v1/graph/node/{id}.'],
    [
        'bare surface root',
        'Lists /api/datasets, newest first.',
        'Lists /api/v1/datasets, newest first.',
    ],
    ['unpublished surface', 'Use /api/skills/{id} instead.', 'Use /api/skills/{id} instead.'],
    ['codes path', 'Codes live at /codes/{code}.', 'Codes live at /codes/{code}.'],
];

for (const [name, prose, expected] of MENTIONS) {
    test(`publicOpenApi: path mentions, ${name}`, () => {
        const document = structuredClone(DOCUMENT);
        const get = document.paths['/api/datasets'].get as Record<string, unknown>;

        get.description = prose;
        get.summary = prose;
        Object.assign(document.info, { description: prose });
        Object.assign(document.components.schemas.Manifest, {
            properties: {
                nested: { type: 'object', properties: { deep: { description: prose } } },
            },
        });

        const out = publicOpenApi(document);
        const kept = out.paths['/api/v1/datasets'] as { get: Record<string, unknown> };
        const manifest = out.components?.schemas?.Manifest as {
            properties: { nested: { properties: { deep: { description: string } } } };
        };

        assert.equal(kept.get.description, expected);
        assert.equal(kept.get.summary, expected);
        assert.equal((out.info as { description: string }).description, expected);
        assert.equal(manifest.properties.nested.properties.deep.description, expected);
    });
}

test('publicOpenApi: path mentions in examples, defaults and property names stay as they are', () => {
    const document = structuredClone(DOCUMENT);

    Object.assign(document.components.schemas.Manifest, {
        example: { description: 'GET /api/graph/node/{id}' },
        properties: {
            description: { type: 'string', default: '/api/graph/x', examples: ['/api/graph/x'] },
            example: { type: 'string', description: 'Via /api/graph/x.' },
        },
    });

    const manifest = publicOpenApi(document).components?.schemas?.Manifest as {
        example: unknown;
        properties: Record<string, Record<string, unknown>>;
    };

    assert.deepEqual(manifest.example, { description: 'GET /api/graph/node/{id}' });
    assert.equal(manifest.properties.description.default, '/api/graph/x');
    assert.deepEqual(manifest.properties.description.examples, ['/api/graph/x']);
    assert.equal(manifest.properties.example.description, 'Via /api/v1/graph/x.');
});

const upstreamOf = (body: string, init: ResponseInit) => new Response(body, init);

test('rewriteOpenApi: rewrites a 200 JSON document with a short public cache life', async () => {
    const body = JSON.stringify(DOCUMENT);
    const out = await rewriteOpenApi(
        upstreamOf(body, {
            headers: {
                'content-type': 'application/json',
                'content-length': String(body.length),
                'x-dfo-commit': 'abc',
                'x-dfo-trace-id': 't1',
            },
        }),
    );

    assert.equal(out.status, 200);
    assert.equal(out.headers.get('cache-control'), OPENAPI_CACHE_CONTROL);
    assert.equal(out.headers.get('content-length'), null);
    assert.equal(out.headers.get('x-dfo-trace-id'), 't1');
    assert.equal(out.headers.get('x-dfo-commit'), 'abc');
    assert.deepEqual(await out.json(), publicOpenApi(structuredClone(DOCUMENT)));
});

test('rewriteOpenApi: passes an error, a non-JSON body and a JSON body without paths through', async () => {
    const cases: [string, ResponseInit][] = [
        [
            '{"type":"/codes/upstream_failed"}',
            { status: 503, headers: { 'content-type': 'application/problem+json' } },
        ],
        ['<html>busy</html>', { status: 200, headers: { 'content-type': 'text/html' } }],
        ['{"paths": oops', { status: 200, headers: { 'content-type': 'application/json' } }],
        ['{"detail":"no"}', { status: 200, headers: { 'content-type': 'application/json' } }],
    ];

    for (const [body, init] of cases) {
        const out = await rewriteOpenApi(upstreamOf(body, init));

        assert.equal(out.status, init.status, body);
        assert.equal(out.headers.get('cache-control'), null, body);
        assert.equal(await out.text(), body);
    }
});
