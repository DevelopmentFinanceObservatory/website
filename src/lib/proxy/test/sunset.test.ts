import '../../test/serverModules.ts';

import assert from 'node:assert/strict';
import test from 'node:test';

const { legacyApi, withLegacyNotice } = await import('../sunset.ts');
const { NextRequest } = await import('next/server.js');

const req = (path: string, method = 'GET') =>
    new NextRequest(`https://site.test${path}`, { method });
const sample = { deprecated_at: '2027-01-01T00:00:00Z', sunset_at: '2027-07-01T00:00:00Z' };

test('legacy notices are configured per group and include unversioned aliases and HEAD', (t) => {
    const saved = process.env.V1_ROUTE_NOTICES;
    t.after(() => {
        if (saved === undefined) delete process.env.V1_ROUTE_NOTICES;
        else process.env.V1_ROUTE_NOTICES = saved;
    });
    const answer = () =>
        new Response(null, {
            status: 304,
            headers: {
                etag: '"unchanged"',
                'access-control-allow-origin': '*',
                'access-control-expose-headers': 'ETag',
            },
        });
    delete process.env.V1_ROUTE_NOTICES;
    assert.equal(
        withLegacyNotice(req('/api/graph/variables/table'), answer()).headers.get('sunset'),
        null,
    );

    process.env.V1_ROUTE_NOTICES = JSON.stringify({
        graph: sample,
        components: { deprecated_at: sample.deprecated_at },
    });

    for (const path of ['/api/graph/variables/table', '/api/v1/graph/variables/table']) {
        const result = withLegacyNotice(req(path, 'HEAD'), answer());

        assert.equal(result.status, 304);
        assert.equal(result.headers.get('etag'), '"unchanged"');
        assert.equal(result.headers.get('deprecation'), '@1798761600');
        assert.equal(result.headers.get('sunset'), 'Thu, 01 Jul 2027 00:00:00 GMT');
        assert.equal(
            result.headers.get('access-control-expose-headers'),
            'ETag, Deprecation, Sunset',
        );
    }

    const component = withLegacyNotice(req('/api/presentation/components/abc'), answer());
    assert.equal(component.headers.get('deprecation'), '@1798761600');
    assert.equal(component.headers.get('sunset'), null);

    // Every address of a group carries its notice, and an address outside the table none.
    process.env.V1_ROUTE_NOTICES = JSON.stringify({
        graph: sample,
        search: sample,
        'share-slots': sample,
    });

    for (const [path, method, noticed] of [
        ['/api/v1/graph/schema', 'GET', true],
        ['/api/v1/graph/schema/terms/un_system', 'GET', true],
        ['/api/v1/graph/schema/usage/base', 'GET', true],
        ['/api/v1/graph/schema/search', 'GET', true],
        ['/api/v1/graph/schema/check', 'POST', true],
        ['/api/v1/graph/schema/node/dc/base/WDI', 'GET', true],
        ['/api/v1/search/stated-scope', 'POST', true],
        ['/api/v1/presentation/shares/abc', 'GET', true],
        ['/api/v1/presentation/shares/abc', 'PUT', false],
        ['/api/v1/datasets/heads', 'GET', false],
        ['/api/v1/graph/unknown', 'GET', false],
    ] as const) {
        assert.equal(
            withLegacyNotice(req(path, method), answer()).headers.has('deprecation'),
            noticed,
            `${method} ${path}`,
        );
    }
});

test('legacy notices keep refusal status and body, and omit invalid configured dates', async (t) => {
    const saved = process.env.V1_ROUTE_NOTICES;
    t.after(() => {
        if (saved === undefined) delete process.env.V1_ROUTE_NOTICES;
        else process.env.V1_ROUTE_NOTICES = saved;
    });
    const route = legacyApi(() => assert.fail('a retired address reached its handler'));
    const request = req('/api/v1/presentation/shares/abc/slots/0/data');

    process.env.V1_ROUTE_NOTICES = JSON.stringify({
        'share-slots': { deprecated_at: '2027-02-31T00:00:00Z', sunset_at: sample.sunset_at },
    });
    assert.equal((await route(request)).headers.get('deprecation'), null);

    process.env.V1_ROUTE_NOTICES = JSON.stringify({ 'share-slots': sample });
    const refused = await route(request);

    assert.equal(refused.status, 410);
    assert.equal((await refused.json()).code, 'route_removed');
    assert.equal(refused.headers.get('deprecation'), '@1798761600');
});
