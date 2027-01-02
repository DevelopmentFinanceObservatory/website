import assert from 'node:assert/strict';
import test from 'node:test';

import type { Route } from 'playwright-core';

import { searchShareOf } from '../../src/lib/search/searchSharePayload.ts';
import { definiteSingle } from '../../src/lib/search/test/fixtures/definite-single.ts';
import { definite, resolution } from '../../src/lib/search/test/fixtures/resolution.ts';
import { replay, createSearchReplay, type Handler } from './legacySearchReplay.ts';

// This suite needs the actual editor. The native suite has a separate browser bundle
// so it can also run after the editor's source has been removed.
const view = createSearchReplay(
    `
    import { createRoot } from 'react-dom/client';
    import DataSearch from '@/components/organisms/DataSearch/v1/DataSearch';
    const root = document.querySelector('main');
    createRoot(root).render(
        <DataSearch catalogue={null} guest={false} studioRouting={false}
            versions={!root.hasAttribute('data-versions-rollback')} />
    );
`,
    false,
);

const RESOLVE = '/api/legacy-search/search/resolve';
const reading = definite(resolution(definiteSingle).parts[0]);
const spec = reading.spec.spec_id;
const frame = `/api/legacy-search/datasets/${spec}/cv_a1`;
const share = 'OldS1234';
const query = 'Population of Kenya in 2020';
const recorded = definiteSingle as Record<string, unknown> & { parts: Record<string, unknown>[] };
const searchAnswer = {
    ...recorded,
    parts: recorded.parts.map((part) => ({
        ...part,
        entry: {
            entry_kind: 'identity',
            variable_text: part.variable_text,
            identity: reading.spec.identity,
        },
    })),
};
const storedRows = {
    series: [
        {
            stat_var: { ref: 'Count_Person', label: 'Stored population' },
            entities: [],
            points: [{ date: '2021', value: 31415 }],
            total_obs: 1,
        },
    ],
    total_obs: 1,
    truncated: false,
};

const stream = (route: Route, response: unknown = searchAnswer) =>
    route.fulfill({
        contentType: 'text/event-stream',
        body:
            `event: response\ndata: ${JSON.stringify({ kind: 'response', response })}\n\n` +
            'event: done\ndata: {"kind":"done","warnings":[]}\n\n',
    });

const snapshotShare =
    (contentVersion: string | null, withdrawnParts?: number[]): Handler =>
    (route) =>
        route.fulfill({
            json: {
                id: share,
                query,
                mode: 'snapshot',
                createdAt: '2026-10-01',
                withdrawnParts,
                refs: [
                    {
                        partIndex: 0,
                        variableText: 'population',
                        specId: spec,
                        identity: reading.spec.identity,
                        contentVersion,
                        operations: [],
                        entityGroups: null,
                        assumptions: null,
                    },
                ],
            },
        });

test('the rollback editor does not resubmit a fully withdrawn share', replay, async (t) => {
    const { page, calls, errors } = await view(t, new URLSearchParams({ share }), {
        [`/api/share/${share}`]: (route) =>
            route.fulfill({
                json: { id: share, query, mode: 'snapshot', refs: [], withdrawnParts: [0] },
            }),
    });
    await page.getByText('The data in this share was withdrawn.', { exact: true }).waitFor();
    assert.deepEqual(calls, [`GET /api/share/${share}`]);
    assert.deepEqual(errors, []);
});

test(
    'the rollback editor retains the link when a live share has no safe older reference',
    replay,
    async (t) => {
        const { page, calls, errors } = await view(t, new URLSearchParams({ share }), {
            [`/api/share/${share}`]: (route) =>
                route.fulfill({
                    json: {
                        id: share,
                        query,
                        mode: 'live',
                        identityVersion: 2,
                        refs: [{ partIndex: 0, specId: spec, contentVersion: null }],
                        v1Refs: [],
                    },
                }),
        });
        await page.getByText('This share is unavailable.', { exact: true }).waitFor();
        assert.equal(new URL(page.url()).searchParams.get('share'), share);
        assert.deepEqual(calls, [`GET /api/share/${share}`]);
        assert.deepEqual(errors, []);
    },
);

test(
    'the mixed rollback editor replays the compatible unpinned part as live data',
    replay,
    async (t) => {
        const inputs: unknown[] = [];
        const heading = 'Current population of Kenya';
        const unpinned = {
            part_index: 0,
            spec_id: spec,
            variable_text: query,
            content_version: null,
            artifact_digest: null,
        };
        const shared = searchShareOf({
            id: share,
            kind: 'search',
            mode: 'live',
            title: query,
            revision: 1,
            slots: [],
            createdAt: '2026-10-01',
            payload: {
                query,
                identity_version: 2,
                version_parts: [{ ...unpinned, identity: { identity_version: 2 } }],
                parts: [{ ...unpinned, identity: reading.spec.identity }],
            },
        });
        assert.ok(shared);
        const { page, calls, errors } = await view(
            t,
            new URLSearchParams({ share }),
            {
                [`/api/share/${share}`]: (route) => route.fulfill({ json: shared }),
                [RESOLVE]: (route) => {
                    inputs.push(route.request().postDataJSON().input);
                    return stream(route, {
                        ...searchAnswer,
                        sentence_plan: [{ kind: 'text', segment: 'heading', text: heading }],
                    });
                },
            },
            { mainAttributes: 'data-versions-rollback' },
        );
        await page.getByRole('heading', { name: heading }).waitFor();
        assert.deepEqual(inputs, [
            {
                kind: 'dataset_resubmit',
                raw_query: query,
                entries: [
                    {
                        entry_kind: 'identity',
                        identity: reading.spec.identity,
                        variable_text: query,
                    },
                ],
            },
        ]);
        assert.equal(await page.getByText(/Snapshot · data as of|31,415/).count(), 0);
        assert.deepEqual(calls, [`GET /api/share/${share}`, `POST ${RESOLVE}`]);
        assert.deepEqual(errors, []);
    },
);

test(
    'the rollback editor shows the surviving snapshot and names the missing part',
    replay,
    async (t) => {
        const { page, calls, errors } = await view(t, new URLSearchParams({ share }), {
            [`/api/share/${share}`]: snapshotShare('cv_a1', [1]),
            [RESOLVE]: stream,
            [`${frame}/observations`]: (route) => route.fulfill({ json: storedRows }),
        });
        await page.getByText('The data for part 2 was withdrawn.', { exact: true }).waitFor();
        assert.deepEqual(
            calls.toSorted(),
            [`GET /api/share/${share}`, `GET ${frame}/observations`, `POST ${RESOLVE}`].toSorted(),
        );
        assert.deepEqual(errors, []);
    },
);
