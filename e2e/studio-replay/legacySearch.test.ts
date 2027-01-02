import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import test from 'node:test';

import { encodePermalinkState } from '../../src/lib/search/permalink.ts';
import { placeCatalogueKenyaBody } from '../../src/lib/search/test/fixtures/catalogue-bodies.ts';
import { definiteSingle } from '../../src/lib/search/test/fixtures/definite-single.ts';
import { definite, resolution } from '../../src/lib/search/test/fixtures/resolution.ts';
import {
    answerTranscript,
    generatedAnswer,
    streamFixtures,
} from '../../src/lib/search/v2/test/fixtures/streams.ts';
import { versionFacts } from '../../src/lib/test/contractBodies.ts';
import { ORIGIN, replay, createSearchReplay, type Handler } from './legacySearchReplay.ts';

const reading = definite(resolution(definiteSingle).parts[0]);
const spec = reading.spec.spec_id;
const share = 'OldS1234';
const query = 'Population of Kenya in 2020';

const view = createSearchReplay(
    `
    import { createRoot } from 'react-dom/client';
    import DataSearchV2 from '@/components/organisms/DataSearch/DataSearchV2';
    const root = document.querySelector('main');
    createRoot(root).render(
        <DataSearchV2 catalogue={null} guest={false} studioRouting={false} studioSeed={false}
            startNewOnServer={root.hasAttribute('data-search-rollback')} />
    );
`,
    true,
);

const snapshotShare =
    (contentVersion: string | null): Handler =>
    (route) =>
        route.fulfill({
            json: {
                id: share,
                query,
                mode: 'snapshot',
                createdAt: '2026-10-01',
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

test(
    'native edited links show the original question and typed decline without either Search resolve route',
    replay,
    async (t) => {
        const restored = streamFixtures.declined;
        assert.ok(restored.ends.kind === 'answer');
        const { question } = restored.ends.answer;
        const encoded = await encodePermalinkState({
            query: question,
            edits: [
                {
                    part: 0,
                    variableText: 'temperature',
                    entry: { entry_kind: 'parsed', part: { variable_text: 'temperature' } },
                },
            ],
        });
        const restore = '/api/search-restore';
        const { page, calls, errors } = await view(
            t,
            new URLSearchParams({ s: encoded, q: 'A different question from the URL' }),
            {
                [restore]: (route) => {
                    assert.deepEqual(route.request().postDataJSON(), { permalink: encoded });
                    return route.fulfill({
                        contentType: 'text/event-stream',
                        body: restored.transcript,
                    });
                },
            },
        );
        await page.getByRole('heading', { name: question }).waitFor();
        await page
            .getByText(
                'The question asks for no published statistic about a place, a population or a financial flow.',
            )
            .waitFor();
        assert.deepEqual(calls, [`POST ${restore}`]);
        assert.deepEqual(errors, []);
    },
);

test(
    'the native catalogue callout shows country counts without a v1 request',
    replay,
    async (t) => {
        const answer = generatedAnswer('catalogue-kenya.catalogueKenya.json');
        const catalogue = '/api/search-catalogue';
        const { page, calls, errors } = await view(t, new URLSearchParams({ q: answer.question }), {
            '/v2/search/resolve': (route) =>
                route.fulfill({
                    contentType: 'text/event-stream',
                    body: answerTranscript(answer),
                }),
            [catalogue]: (route) => {
                assert.equal(
                    new URL(route.request().url()).searchParams.get('place'),
                    'country/KEN',
                );
                return route.fulfill({ json: placeCatalogueKenyaBody });
            },
        });
        await page
            .getByText(
                'DFO holds aid, debt and development data there, with 900 variables from 12 publishers.',
            )
            .waitFor();
        assert.deepEqual(calls, ['POST /v2/search/resolve', `GET ${catalogue}`]);
        assert.deepEqual(errors, []);
    },
);

test(
    'a refused edited link shows the problem without running the URL question',
    replay,
    async (t) => {
        const restore = '/api/search-restore';
        const { page, calls, errors } = await view(
            t,
            new URLSearchParams({ s: 'broken', q: 'A question that must not run' }),
            {
                [restore]: (route) =>
                    route.fulfill({
                        status: 400,
                        contentType: 'application/problem+json',
                        body: JSON.stringify({
                            type: 'https://developmentfinance.org/problems/request_invalid',
                            status: 400,
                            code: 'request_invalid',
                            action: 'fix',
                            detail: 'The edited search link is invalid.',
                        }),
                    }),
            },
        );
        await page.getByText('The edited search link is invalid.', { exact: true }).waitFor();
        assert.deepEqual(calls, [`POST ${restore}`]);
        assert.deepEqual(errors, []);
    },
);

test(
    'Start New from a saved v2 dataset asks the server for bare /data during Search rollback',
    replay,
    async (t) => {
        const version = `cv_${'a1'.repeat(16)}`;
        const facts = `/v2/datasets/${spec}/versions/${version}`;
        const { page, calls, errors } = await view(
            t,
            new URLSearchParams({ spec, v: version, iv: '2' }),
            {
                [facts]: (route) =>
                    route.fulfill({
                        json: versionFacts({
                            dataset: spec,
                            id: version,
                            sentence: 'Saved population',
                        }),
                    }),
            },
            { mainAttributes: 'data-search-rollback' },
        );
        await page.getByText('Saved population', { exact: true }).waitFor();

        const [opened] = await Promise.all([
            page.waitForResponse(
                (response) =>
                    response.request().isNavigationRequest() && response.url() === `${ORIGIN}/data`,
            ),
            page.getByRole('button', { name: 'Start New' }).click(),
        ]);
        assert.equal(opened.status(), 200);
        assert.deepEqual(calls, [`GET ${facts}`]);
        assert.deepEqual(errors, []);
    },
);

test(
    'a withdrawn part is named without requesting its data or hiding the surviving snapshot',
    replay,
    async (t) => {
        const version = `cv_${'a1'.repeat(16)}`;
        const facts = `/v2/datasets/${spec}/versions/${version}`;
        const { page, calls, errors } = await view(t, new URLSearchParams({ share }), {
            [`/api/share/${share}`]: (route) =>
                route.fulfill({
                    json: {
                        id: share,
                        query,
                        mode: 'snapshot',
                        withdrawnParts: [0],
                        refs: [
                            {
                                partIndex: 1,
                                specId: spec,
                                variableText: 'Population',
                                contentVersion: version,
                            },
                        ],
                    },
                }),
            [facts]: (route) =>
                route.fulfill({
                    json: versionFacts({
                        dataset: spec,
                        id: version,
                        sentence: 'Saved population',
                    }),
                }),
        });
        await page.getByText('Saved population', { exact: true }).waitFor();
        assert.equal(
            await page.getByText('The data for part 1 was withdrawn.', { exact: true }).count(),
            1,
        );
        assert.deepEqual(calls, [`GET /api/share/${share}`, `GET ${facts}`]);
        assert.deepEqual(errors, []);
    },
);

test(
    'native old spec link displays its stored version and downloads its CSV without v1',
    replay,
    async (t) => {
        const version = `cv_${'a1'.repeat(16)}`;
        const facts = `/v2/datasets/${spec}/versions/${version}`;
        const csv = 'year,population\n2021,31415\n';
        const requests: string[] = [];
        const storage = createServer((request, response) => {
            requests.push(`${request.method} ${request.url}`);
            response
                .writeHead(200, {
                    'Content-Type': 'text/csv',
                    'Content-Disposition': 'attachment; filename="population.csv"',
                })
                .end(csv);
        });
        const listening = once(storage, 'listening');
        storage.listen(0, '127.0.0.1');
        await listening;
        t.after(() => storage.close());
        const address = storage.address();
        assert.ok(address && typeof address === 'object');
        const fileUrl = `http://127.0.0.1:${address.port}/population.csv`;
        const { page, calls, errors } = await view(
            t,
            new URLSearchParams({ spec, v: version }),
            {
                [facts]: (route) =>
                    route.fulfill({
                        json: versionFacts({
                            dataset: spec,
                            id: version,
                            sentence: 'Saved population',
                            files: { csv: { href: fileUrl, state: 'stored' } },
                        }),
                    }),
            },
            { fileUrl },
        );
        await page.getByText('Saved population', { exact: true }).waitFor();
        const [download] = await Promise.all([
            page.waitForEvent('download'),
            page.getByRole('link', { name: 'Download CSV' }).click(),
        ]);
        assert.equal(await readFile(await download.path(), 'utf8'), csv);
        assert.deepEqual(calls, [`GET ${facts}`]);
        assert.deepEqual(requests, ['GET /population.csv']);
        assert.deepEqual(errors, []);
    },
);

test('native old snapshot shows live data when its version is absent', replay, async (t) => {
    const dataset = `/v2/datasets/${spec}`;
    const version = `cv_${'a1'.repeat(16)}`;
    const { page, calls, errors } = await view(t, new URLSearchParams({ share }), {
        [`/api/share/${share}`]: snapshotShare(null),
        [`${dataset}/versions`]: (route) =>
            route.fulfill({
                json: versionFacts({
                    dataset: spec,
                    id: version,
                    sentence: 'Current population',
                }),
            }),
    });
    await page.getByText('Current population', { exact: true }).waitFor();
    await page
        .getByText('This older snapshot did not store a version. These figures are live data.', {
            exact: true,
        })
        .waitFor();
    assert.deepEqual(calls, [`GET /api/share/${share}`, `POST ${dataset}/versions`]);
    assert.deepEqual(errors, []);
});

test(
    'native old share names withdrawn parts without requesting v1 or withdrawn data',
    replay,
    async (t) => {
        const { page, calls, errors } = await view(t, new URLSearchParams({ share }), {
            [`/api/share/${share}`]: (route) =>
                route.fulfill({
                    json: { id: share, query, mode: 'snapshot', refs: [], withdrawnParts: [0] },
                }),
        });
        await page.getByText('The data for part 1 was withdrawn.', { exact: true }).waitFor();
        assert.deepEqual(calls, [`GET /api/share/${share}`]);
        assert.deepEqual(errors, []);
    },
);

/** The two reads the page makes of each definite part of `answer`: its version,
 *  then the version's rows. */
const rowReads = (answer: ReturnType<typeof generatedAnswer>) => {
    const version = `cv_${'a1'.repeat(16)}`;
    const handlers: Record<string, Handler> = {};
    const expected: string[] = [];

    for (const part of answer.parts) {
        if (part.status !== 'definite') continue;

        const versions = `/v2/datasets/${part.dataset.id}/versions`;
        const rows = `${versions}/${version}/data`;

        handlers[versions] = (route) =>
            route.fulfill({ json: versionFacts({ dataset: part.dataset.id, id: version }) });
        handlers[rows] = (route) =>
            route.fulfill({
                json: { items: [{ stat_var: 'Count_Person', time_period: '2020', value: 31415 }] },
            });
        expected.push(`POST ${versions}`, `GET ${rows}`);
    }

    return { handlers, expected };
};

test('native old edited link displays its restored answer without v1', replay, async (t) => {
    const restored = streamFixtures.keepAlive;
    assert.equal(restored.ends.kind, 'answer');
    if (restored.ends.kind !== 'answer') throw new Error('answer missing');
    const encoded = await encodePermalinkState({
        query: restored.ends.answer.question,
        edits: [
            {
                part: 0,
                variableText: 'population',
                entry: {
                    entry_kind: 'parsed',
                    part: { variable_text: 'population', entities: [{ text: 'Kenya' }] },
                },
            },
        ],
    });
    const reads = rowReads(restored.ends.answer);
    const { page, calls, errors } = await view(t, new URLSearchParams({ s: encoded }), {
        ...reads.handlers,
        '/api/search-restore': (route) => {
            assert.deepEqual(route.request().postDataJSON(), { permalink: encoded });
            return route.fulfill({
                contentType: 'text/event-stream',
                body: restored.transcript,
            });
        },
    });
    await page.getByText('Kenya', { exact: true }).first().waitFor();
    await page.getByText('31,415', { exact: true }).waitFor();
    assert.deepEqual(calls, ['POST /api/search-restore', ...reads.expected]);
    assert.deepEqual(errors, []);
});

test('a restored link shows each stale edit beside its part or question', replay, async (t) => {
    const restored = streamFixtures.keepAlive;
    assert.ok(restored.ends.kind === 'answer');
    const answer = restored.ends.answer;
    const present = 'The saved population edit no longer matches this part.';
    const missing = 'The saved aid edit no longer has a matching part.';
    const warning = (partIndex: number, detail: string) => ({
        code: 'saved_edit_stale',
        severity: 'warn' as const,
        params: { part_index: partIndex },
        detail,
    });
    const [part, ...parts] = answer.parts;
    assert.ok(part);
    const encoded = await encodePermalinkState({
        query: answer.question,
        edits: [
            {
                part: part.index,
                variableText: 'population',
                entry: { entry_kind: 'parsed', part: { variable_text: 'population' } },
            },
            {
                part: 5,
                variableText: 'aid',
                entry: { entry_kind: 'parsed', part: { variable_text: 'aid' } },
            },
        ],
    });
    const reads = rowReads(answer);
    const { page, calls, errors } = await view(t, new URLSearchParams({ s: encoded }), {
        ...reads.handlers,
        '/api/search-restore': (route) =>
            route.fulfill({
                contentType: 'text/event-stream',
                body: answerTranscript({
                    ...answer,
                    parts: [
                        {
                            ...part,
                            warnings: [...(part.warnings ?? []), warning(part.index, present)],
                        },
                        ...parts,
                    ],
                    warnings: [...(answer.warnings ?? []), warning(5, missing)],
                }),
            }),
    });

    await page.getByText('Kenya', { exact: true }).first().waitFor();
    await page
        .locator(`article[data-part="${part.index}"]`)
        .getByRole('status')
        .filter({ hasText: present })
        .waitFor();
    await page.getByRole('status').filter({ hasText: missing }).waitFor();
    assert.equal(await page.getByText(present, { exact: true }).count(), 1);
    assert.equal(await page.getByText(missing, { exact: true }).count(), 1);
    await page.getByText('31,415', { exact: true }).waitFor();
    assert.deepEqual(calls, ['POST /api/search-restore', ...reads.expected]);
    assert.deepEqual(errors, []);
});

test('native old snapshot share reads its stored version without v1', replay, async (t) => {
    const version = `cv_${'a1'.repeat(16)}`;
    const facts = `/v2/datasets/${spec}/versions/${version}`;
    const { page, calls, errors } = await view(t, new URLSearchParams({ share }), {
        [`/api/share/${share}`]: snapshotShare(version),
        [facts]: (route) =>
            route.fulfill({
                json: versionFacts({ dataset: spec, id: version, sentence: 'Saved snapshot' }),
            }),
    });
    await page.getByText('Saved snapshot', { exact: true }).waitFor();
    assert.deepEqual(calls, [`GET /api/share/${share}`, `GET ${facts}`]);
    assert.deepEqual(errors, []);
});
