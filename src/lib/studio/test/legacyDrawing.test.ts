import assert from 'node:assert/strict';
import test from 'node:test';

import { readLegacyDrawing } from '../../components/legacyDrawing.ts';
import { readPeriodMode } from '../liveBackend.ts';
import { apisReplies, problemReply } from '../../test/contractBodies.ts';

const APIS = 'https://apis.example.org';
const ID = 'cmp_00000000000000000000000002';
const TARGET = 'comp_00000000000000000000000002';
const FRAME = { spec_id: 'spec_a', content_version: 'cv_a' };
const DRAWING = {
    component_id: ID,
    revision: 3,
    resolved_payload: {
        component_id: ID,
        revision: 3,
        component: { type: 'table' },
        provenance: { inputs: [FRAME] },
    },
    fact_summary: {
        changed: [],
        series: [],
        series_cut: 0,
        window: null,
        unit: null,
        change: null,
        source_refs: null,
        order: null,
        defaults: [],
    },
    catalog_version: 'release',
    stored_intent: { frame_ref: FRAME, type: 'table' },
    period_mode: 'fixed',
    period_start: null,
    period_end: null,
    period_grain: null,
    latest_periods: null,
};

test('a legacy drawing reads the first-party route once, with no redirect, and keeps the original revision', async (t) => {
    const errors = t.mock.method(console, 'error', () => {});
    let originalRevision = 3;
    const calls: string[] = [];
    const backend = {
        base: APIS,
        fetch: apisReplies(async (url: string | URL | Request, init?: RequestInit) => {
            const path = new URL(String(url));

            assert.equal(path.origin, APIS);
            assert.equal(init?.redirect, 'error');
            calls.push(path.pathname + path.search);

            return Response.json({ ...DRAWING, revision: originalRevision });
        }),
    };

    assert.deepEqual(await readLegacyDrawing(backend, ID, 3), DRAWING);
    // A comp_ id answers the drawing of the card it maps from.
    assert.deepEqual(await readLegacyDrawing(backend, TARGET), DRAWING);
    assert.deepEqual(calls.splice(0), [
        `/internal/presentation/components/${ID}/legacy?revision=3`,
        `/internal/presentation/components/${TARGET}/legacy`,
    ]);

    originalRevision = 2;
    assert.equal(await readLegacyDrawing(backend, ID, 3), null);
    assert.deepEqual(
        errors.mock.calls.map((call) => call.arguments[1]),
        [{ component: ID, status: 200, code: 'backend_invalid' }],
    );
    // An 8-character share id names no card, so nothing is read.
    assert.equal(await readLegacyDrawing(backend, 'Abcd1234'), null);
    assert.deepEqual(calls, [`/internal/presentation/components/${ID}/legacy?revision=3`]);
});

test('a refused legacy drawing logs its status and code, and a card with no component logs none', async (t) => {
    const errors = t.mock.method(console, 'error', () => {});

    for (const [status, code, logged] of [
        [401, 'unauthenticated', [{ component: ID, status: 401, code: 'unauthenticated' }]],
        [404, 'not_found', []],
    ] as const) {
        const fetchImpl = async () => problemReply(status, code);

        assert.equal(await readLegacyDrawing({ base: APIS, fetch: fetchImpl }, ID, 3), null);
        assert.deepEqual(
            errors.mock.calls.map((call) => call.arguments[1]),
            logged,
        );
        errors.mock.resetCalls();
    }
});

test('legacy period reads keep the exact saved revision when its compatibility view is missing', async () => {
    let available = true;
    const calls: string[] = [];
    const ref = { component_id: ID, revision: 3 };

    process.env.V2_COMPONENTS_ENABLED = 'true';

    const read = apisReplies(async (url: string | URL | Request) => {
        const pathname = new URL(String(url)).pathname;
        calls.push(pathname);

        if (pathname.startsWith('/internal/')) {
            return available ? Response.json(DRAWING) : problemReply(404, 'not_found');
        }

        return Response.json({ period_mode: 'rolling' });
    });
    const backend = { apisBase: APIS, fetch: read, firstPartyFetch: read };

    assert.equal(await readPeriodMode(backend, ref), 'fixed');
    available = false;
    assert.equal(await readPeriodMode(backend, ref), 'rolling');
    assert.deepEqual(calls, [
        `/internal/presentation/components/${ID}/legacy`,
        `/internal/presentation/components/${ID}/legacy`,
        `/api/presentation/components/${ID}`,
    ]);
});
