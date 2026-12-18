import assert from 'node:assert/strict';
import test from 'node:test';

import { readLegacyDrawing } from '../../components/legacyDrawing.ts';
import { readPeriodMode } from '../liveBackend.ts';

const APIS = 'https://apis.example.org';
const ID = 'cmp_00000000000000000000000002';
const TARGET = 'comp_00000000000000000000000002';
const DRAWING = {
    component_id: ID,
    revision: 3,
    resolved_payload: { component: { type: 'table' } },
    fact_summary: { series: [] },
    catalog_version: 'release',
    stored_intent: { frame_ref: { spec_id: 'spec_a', content_version: 'cv_a' }, type: 'table' },
    period_mode: 'fixed',
};

test('a legacy drawing follows only a checked component alias and keeps the original revision', async () => {
    let location = `/v2/components/${TARGET}?view=legacy&revision=3`;
    let originalRevision = 3;
    const calls: string[] = [];
    const backend = {
        base: APIS,
        fetch: async (url: string | URL | Request, init?: RequestInit) => {
            const path = new URL(String(url));

            assert.equal(path.origin, APIS);
            assert.equal(init?.redirect, 'manual');
            calls.push(path.pathname + path.search);

            return path.pathname.endsWith(ID)
                ? new Response(null, { status: 308, headers: { location } })
                : Response.json({ ...DRAWING, revision: originalRevision });
        },
    };

    assert.deepEqual(await readLegacyDrawing(backend, ID, 3), DRAWING);
    assert.deepEqual(calls.splice(0), [
        `/v2/components/${ID}?view=legacy&revision=3`,
        `/v2/components/${TARGET}?view=legacy&revision=3`,
    ]);

    originalRevision = 2;
    assert.equal(await readLegacyDrawing(backend, ID, 3), null);
    calls.length = 0;

    location = `https://outside.invalid/v2/components/${TARGET}?view=legacy&revision=3`;
    assert.equal(await readLegacyDrawing(backend, ID, 3), null);
    assert.deepEqual(calls, [`/v2/components/${ID}?view=legacy&revision=3`]);
});

test('legacy period reads keep the exact saved revision when its compatibility view is missing', async () => {
    let available = true;
    const calls: string[] = [];
    const ref = { component_id: ID, revision: 3 };

    process.env.V2_COMPONENTS_ENABLED = 'true';

    const backend = {
        apisBase: APIS,
        fetch: async (url: string | URL | Request) => {
            const pathname = new URL(String(url)).pathname;
            calls.push(pathname);

            if (pathname.startsWith('/v2/')) {
                return available ? Response.json(DRAWING) : new Response(null, { status: 404 });
            }

            return Response.json({ period_mode: 'rolling' });
        },
    };

    assert.equal(await readPeriodMode(backend, ref), 'fixed');
    available = false;
    assert.equal(await readPeriodMode(backend, ref), 'rolling');
    assert.deepEqual(calls, [
        `/v2/components/${ID}`,
        `/v2/components/${ID}`,
        `/api/presentation/components/${ID}`,
    ]);
});
