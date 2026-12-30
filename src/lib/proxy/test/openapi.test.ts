/**
 * `openapi.ts`: the site's /openapi.json keeps the /v2 paths and the citation
 * links at their own addresses, drops every other path and the schemas only
 * those used, and drops `servers`, so a client calls the host that served it. Anything but a 200 JSON document passes through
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
        '/v2/search/resolve': op('Resolution'),
        '/v2/datasets': op('Manifest'),
        '/v2/datasets/{dataset}/versions': op('Versions'),
        '/v2/graph/node': op('Node'),
        '/v/{version}': op('Citation'),
        '/internal/skills/{skill_id}': op('Skill'),
        '/internal/presentation/frames/{frame_id}': op('Component'),
        '/v20/datasets': op('Skill'),
    },
    webhooks: { releasePublished: op('ReleaseEvent') },
    components: {
        schemas: {
            Resolution: { properties: { node: { $ref: '#/components/schemas/Node' } } },
            Manifest: { type: 'object' },
            Versions: { type: 'array', items: { $ref: '#/components/schemas/Manifest' } },
            Node: { type: 'object' },
            Citation: { type: 'object' },
            Skill: { type: 'object' },
            Component: { properties: { skill: { $ref: '#/components/schemas/Skill' } } },
            ReleaseEvent: { properties: { release: { $ref: '#/components/schemas/Release' } } },
            Release: { type: 'object' },
        },
    },
};

test('publicOpenApi: keeps the paths the site serves, and drops the upstream servers', () => {
    const out = publicOpenApi(structuredClone(DOCUMENT));

    assert.equal(Object.hasOwn(out, 'servers'), false);
    assert.deepEqual(out.paths, {
        '/v2/search/resolve': DOCUMENT.paths['/v2/search/resolve'],
        '/v2/datasets': DOCUMENT.paths['/v2/datasets'],
        '/v2/datasets/{dataset}/versions': DOCUMENT.paths['/v2/datasets/{dataset}/versions'],
        '/v2/graph/node': DOCUMENT.paths['/v2/graph/node'],
        '/v/{version}': DOCUMENT.paths['/v/{version}'],
    });
    assert.deepEqual(out.info, DOCUMENT.info);
});

test('publicOpenApi: keeps the schemas the kept paths and webhooks reach, through other schemas too', () => {
    const out = publicOpenApi(structuredClone(DOCUMENT));

    assert.deepEqual(out.webhooks, DOCUMENT.webhooks);
    assert.deepEqual(Object.keys(out.components?.schemas ?? {}).sort(), [
        'Citation',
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

    document.paths['/v2/graph/node'] = op('Missing');

    assert.deepEqual(
        Object.keys(publicOpenApi(document).components?.schemas ?? {}),
        Object.keys(DOCUMENT.components.schemas),
    );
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
