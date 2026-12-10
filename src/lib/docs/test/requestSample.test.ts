/**
 * The request body, path and query the API reference's Try-it box and code
 * samples start from (requestSample, requestExample, requestTarget).
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { requestExample, requestSample, requestTarget } from '../reference/requestSample.ts';

const components: Record<string, unknown> = {
    Request: {
        type: 'object',
        required: ['input', 'mode', 'limit', 'tags', 'filters', 'flag'],
        properties: {
            input: {
                oneOf: [{ $ref: '#/Raw' }, { $ref: '#/Parsed' }],
                discriminator: {
                    propertyName: 'kind',
                    mapping: { parsed: '#/Parsed', raw_text: '#/Raw' },
                },
            },
            mode: { type: 'string', enum: ['fast', 'full'] },
            limit: { type: 'integer', default: 25 },
            tags: { type: 'array', items: { type: 'string' } },
            filters: { anyOf: [{ type: 'null' }, { $ref: '#/Filters' }] },
            flag: { type: ['boolean', 'null'] },
            optional: { type: 'string' },
        },
    },
    Raw: {
        type: 'object',
        required: ['query'],
        properties: { kind: { type: 'string' }, query: { type: 'string' } },
    },
    Parsed: { type: 'object', required: ['parts'], properties: { parts: { type: 'array' } } },
    Filters: { type: 'object', required: ['year'], properties: { year: { type: 'number' } } },
    Loop: { type: 'object', required: ['next'], properties: { next: { $ref: '#/Loop' } } },
    Short: { type: 'object', required: ['query'], properties: { query: { type: 'string' } } },
    AidExample: { summary: 'Aid', value: { query: 'aid to Kenya' } },
    Year: { name: 'year', in: 'query', example: 2020 },
};

const resolve = (node: unknown): unknown => {
    const ref = (node as { $ref?: string }).$ref;

    return ref ? components[ref.slice(2)] : node;
};

test('a request body carries its required fields, defaults and first union branch, with its tag', () => {
    assert.deepEqual(requestSample({ $ref: '#/Request' }, resolve), {
        input: { kind: 'raw_text', query: '' },
        mode: 'fast',
        limit: 25,
        tags: [],
        filters: { year: 0 },
        flag: false,
    });
});

test('a cycle of references ends instead of looping', () => {
    assert.doesNotThrow(() => requestSample({ $ref: '#/Loop' }, resolve));
});

const BODY_CASES: { name: string; media: unknown; expected: unknown }[] = [
    {
        name: 'the first named example wins over the example and the skeleton',
        media: {
            schema: { $ref: '#/Short' },
            examples: { aid: { $ref: '#/AidExample' }, other: { value: { query: 'other' } } },
            example: { query: 'unnamed' },
        },
        expected: { query: 'aid to Kenya' },
    },
    {
        name: 'the media example is used when there are no named examples',
        media: { schema: { $ref: '#/Short' }, example: { query: 'unnamed' } },
        expected: { query: 'unnamed' },
    },
    {
        name: "the schema's own example is used when the media has none",
        media: {
            schema: { ...(components.Short as object), examples: [{ query: 'from schema' }] },
        },
        expected: { query: 'from schema' },
    },
    {
        name: 'the skeleton is used when nothing has an example',
        media: { schema: { $ref: '#/Short' } },
        expected: { query: '' },
    },
];

for (const { name, media, expected } of BODY_CASES) {
    test(`request body: ${name}`, () => {
        assert.deepEqual(requestExample(media, resolve), expected);
    });
}

const TARGET_CASES: { name: string; parameters: unknown[]; expected: string }[] = [
    {
        name: 'examples fill the path and the query, URL-encoded',
        parameters: [
            { name: 'id', in: 'path', required: true, examples: { a: { value: 'a b/c' } } },
            { name: 'q', in: 'query', required: true, schema: { type: 'string', example: 'x&y' } },
            { $ref: '#/Year' },
            { name: 'tag', in: 'query', example: ['one', 'two'] },
        ],
        expected: '/items/a%20b%2Fc?q=x%26y&year=2020&tag=one&tag=two',
    },
    {
        name: 'without examples or with an empty one, placeholders and required names stay empty',
        parameters: [
            { name: 'id', in: 'path', required: true, schema: { type: 'string', example: '' } },
            { name: 'q', in: 'query', required: true, schema: { type: 'string' } },
            { name: 'page', in: 'query', schema: { type: 'integer' } },
            { name: 'x-key', in: 'header', required: true, example: 'k' },
        ],
        expected: '/items/{id}?q=',
    },
    {
        name: "an operation's parameter replaces its path item's",
        parameters: [
            { name: 'q', in: 'query', required: true, example: 'path item' },
            { name: 'q', in: 'query', required: true, example: 'operation' },
        ],
        expected: '/items/{id}?q=operation',
    },
];

for (const { name, parameters, expected } of TARGET_CASES) {
    test(`request target: ${name}`, () => {
        assert.equal(requestTarget('/items/{id}', parameters, resolve), expected);
    });
}
