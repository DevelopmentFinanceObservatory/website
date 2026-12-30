/**
 * One reader's journey over the production build with every v2 switch on and
 * every v1 route group retired: search, edited and saved links, a stored
 * share and its file, a share made and withdrawn, a legacy card's rows and
 * the Graph bridge. The stub dfo-apis serves the v2 and internal routes
 * alone, so any call to a public v1 route fails the test.
 */
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import test from 'node:test';

import { chromium } from 'playwright-core';

import { makeReader } from './account.ts';
import { startSite } from './site.ts';
import { apisCall } from '../../src/lib/apis/call.ts';
import { schemaBody } from '../../src/lib/graphExplorer/test/fixtures.ts';
import {
    placeCatalogueKenyaBody,
    wholeCatalogueBody,
} from '../../src/lib/search/test/fixtures/catalogue-bodies.ts';
import { encodePermalinkState } from '../../src/lib/search/test/fixtures/permalink.ts';
import {
    answerTranscript,
    generatedAnswer,
    streamFixtures,
} from '../../src/lib/search/v2/test/fixtures/streams.ts';
import { CACHE, problemBody, versionFacts } from '../../src/lib/test/contractBodies.ts';
import { checkedServer } from '../../src/lib/test/contractReplies.ts';

const FIRST_SHARD = /^(?:1\/\d+)?$/.test(process.env.STUDIO_REPLAY_SHARD ?? '');

const dataset = `spec_${'a'.repeat(32)}`;
const version = `cv_${'b'.repeat(32)}`;
const digest = 'bc'.repeat(32);
const share = 'OldS1234';
const guestShare = 'Guest123';
const ownerShare = 'Owner123';
const card = 'cmp_00000000000000000000000002';
const proof = 'old-links-refresh';
const factsPath = `/v2/datasets/${dataset}/versions/${version}`;
const dataPath = `${factsPath}/data?format=csv`;
const signedUrl = 'https://storage.googleapis.com/published/saved.csv';
const archivePath = `/internal/presentation/datasets/${dataset}/versions/${version}/files/${encodeURIComponent(`sha256:${digest}`)}`;
const archiveDownloadPath = `/internal/presentation/datasets/${dataset}/versions/${version}/download`;
const csvDigest = 'de'.repeat(32);
const storedTitle = 'Stored population in Kenya';
const csv = 'year,population\n2021,31415\n';
const question = generatedAnswer('catalogue-kenya.catalogueKenya.json');
const restored = streamFixtures.declined;
assert.ok(restored.ends.kind === 'answer');
const originalQuestion = restored.ends.answer.question;
const editedLink = encodePermalinkState({
    query: originalQuestion,
    edits: [
        {
            part: 0,
            variableText: 'temperature',
            entry: { entry_kind: 'parsed', part: { variable_text: 'temperature' } },
        },
    ],
});
const counts = wholeCatalogueBody.counts;
const emptyOrigin = { indicators: 0, datasets: 0, publishers: 0 };
const globalCatalogue = {
    ...wholeCatalogueBody,
    counts: {
        ...counts,
        by_origin: {
            dfo: {
                indicators: counts.indicators,
                datasets: counts.datasets,
                publishers: counts.publishers,
            },
            data_commons: emptyOrigin,
            un: emptyOrigin,
        },
    },
};

const storedShare = {
    id: share,
    kind: 'search',
    mode: 'snapshot',
    title: storedTitle,
    revision: 1,
    created_at: '2026-12-17T00:00:00Z',
    slots: [],
    payload: {
        query: storedTitle,
        parts: [
            {
                part_index: 0,
                spec_id: dataset,
                content_version: version,
                artifact_digest: `sha256:${digest}`,
            },
        ],
    },
};

test(
    'the built site serves search, old links, Studio export, and Graph without a public v1 request',
    { timeout: 100_000, skip: !FIRST_SHARD && 'the first shard runs it' },
    async (t) => {
        const calls: string[] = [];
        const unexpected: string[] = [];
        const writers: (string | undefined)[] = [];
        const writeTokens = new Map<string, string>();
        let archivedOnly = false;
        const api = createServer(
            checkedServer((req, res) => {
                const path = req.url ?? '/';
                const call = `${req.method} ${path}`;
                calls.push(call);

                const json = (body: unknown, cache: string = CACHE.noStore) =>
                    res
                        .writeHead(200, {
                            'content-type': 'application/json',
                            'cache-control': cache,
                        })
                        .end(JSON.stringify(body));
                const stream = (body: string) =>
                    res
                        .writeHead(200, {
                            'content-type': 'text/event-stream',
                            'cache-control': CACHE.noStore,
                        })
                        .end(body);
                const missing = (code = 'not_found') =>
                    res
                        .writeHead(404, {
                            'content-type': 'application/problem+json',
                            'cache-control': CACHE.noStore,
                        })
                        .end(JSON.stringify(problemBody(404, code)));
                const refuse = () => {
                    unexpected.push(call);
                    return missing();
                };

                if (path.startsWith('/internal/') && req.headers['x-dfo-principal'] !== proof) {
                    req.resume();
                    return refuse();
                }
                if (call === 'POST /internal/presentation/shares') {
                    req.setEncoding('utf8');
                    let body = '';
                    req.on('data', (chunk: string) => {
                        body += chunk;
                    });
                    req.on('end', () => {
                        const { answer, write_token: writeToken } = JSON.parse(body) as {
                            answer?: { parts?: { dataset?: string; version?: string }[] };
                            write_token?: unknown;
                        };
                        const part = answer?.parts?.[0];
                        if (
                            part?.dataset !== dataset ||
                            part.version !== version ||
                            typeof writeToken !== 'string'
                        ) {
                            refuse();
                            return;
                        }

                        const id = writers.length === 0 ? guestShare : ownerShare;
                        const caller = req.headers['x-dfo-caller'];
                        writers.push(typeof caller === 'string' ? caller : undefined);
                        writeTokens.set(id, writeToken);
                        res.writeHead(201, {
                            'content-type': 'application/json',
                            'cache-control': CACHE.noStore,
                        }).end(JSON.stringify({ id, write_token: writeToken }));
                    });
                    return;
                }
                req.resume();
                if (call === `DELETE /internal/presentation/shares/${ownerShare}`) {
                    const expected = writeTokens.get(ownerShare);
                    return expected && req.headers['x-dfo-write-token'] === expected
                        ? res.writeHead(204, { 'cache-control': CACHE.noStore }).end()
                        : refuse();
                }
                if (call === 'GET /internal/search/catalogue') return json(globalCatalogue);
                if (call === 'GET /internal/search/catalogue?place=country%2FKEN')
                    return json(placeCatalogueKenyaBody);
                if (call === 'POST /v2/search/resolve') return stream(answerTranscript(question));
                if (call === 'POST /internal/search/restore') return stream(restored.transcript);
                if (call === `GET /internal/presentation/shares/${share}`) return json(storedShare);
                if (call === `GET /v2/components/${share}`) return missing();
                if (call === `GET ${archivePath}`) return json({ url: signedUrl });
                if (call === `GET ${archiveDownloadPath}`) return json({ url: signedUrl });
                if (call === `GET ${factsPath}`) {
                    if (archivedOnly) return missing('version_unknown');

                    return json(
                        versionFacts({
                            id: version,
                            dataset,
                            sentence: storedTitle,
                            files: {
                                csv: {
                                    href: dataPath,
                                    state: 'stored',
                                    sha256: csvDigest,
                                    bytes: Buffer.byteLength(csv),
                                },
                            },
                        }),
                        CACHE.short,
                    );
                }
                if (call === `GET ${dataPath}`) {
                    return res
                        .writeHead(302, { location: signedUrl, 'cache-control': CACHE.noStore })
                        .end();
                }
                if (call === 'GET /internal/graph/schema') return json(schemaBody());
                if (
                    call ===
                    `GET /internal/presentation/components/${card}/legacy/data?revision=3&format=csv&bundle=false`
                ) {
                    return res
                        .writeHead(200, {
                            'cache-control': CACHE.noStore,
                            'content-type': 'text/csv',
                            'content-disposition': 'attachment; filename="saved.csv"',
                        })
                        .end(csv);
                }
                return refuse();
            }),
        );
        const listening = once(api, 'listening');
        api.listen(0, '127.0.0.1');
        t.after(() => {
            api.closeAllConnections();
            api.close();
            assert.deepEqual(
                unexpected,
                [],
                'Unrecognised upstream requests, including any public v1 call',
            );
        });
        await listening;
        const address = api.address();
        assert.ok(address && typeof address === 'object');
        const reader = await makeReader();
        const site = await startSite(reader, {
            SEARCH_API_BASE: `http://127.0.0.1:${address.port}`,
            LIVE_REFRESH_PRINCIPAL: proof,
            DFO_CALLER_PRINCIPAL: 'old-links-caller',
            CALLER_HMAC_KEY: 'old-links-test-key',
            V2_VERSIONS_ENABLED: 'true',
            V2_SEARCH_ENABLED: 'true',
            V2_COMPONENTS_ENABLED: 'true',
            V2_GRAPH_ENABLED: 'true',
            GRAPH_EXPLORER_EMAIL_DOMAINS: 'example.test',
            V1_ROUTE_RETIREMENTS: JSON.stringify([
                'datasets',
                'graph',
                'search',
                'components',
                'share-slots',
                'share-writes',
            ]),
        }).catch(async (error: unknown) => {
            await reader.close();
            throw error;
        });
        t.after(async () => {
            await site.stop();
            await reader.close();
        });

        const browser = await chromium.launch({ headless: true });
        t.after(() => browser.close());
        const guest = await browser.newContext();
        await guest.route('**/*', (route) => {
            const url = new URL(route.request().url());
            if (
                /^\/api\/(?:legacy-search|v1\/(?!studio(?:\/|$))[^/]+|datasets|search|presentation|graph)(?:\/|$)/.test(
                    url.pathname,
                )
            ) {
                unexpected.push(`browser ${route.request().method()} ${url.pathname}`);
            }
            if (url.href === signedUrl) {
                return route.fulfill({
                    body: csv,
                    headers: {
                        'Content-Type': 'text/csv',
                        'Content-Disposition': 'attachment; filename="saved.csv"',
                    },
                });
            }
            return url.origin === site.url ? route.continue() : route.abort();
        });
        const siteGet = (path: string, options?: { maxRedirects: number }) =>
            apisCall(guest.request.get.bind(guest.request), `${site.url}${path}`, options);
        const page = await guest.newPage();
        const pageErrors: string[] = [];
        page.on('pageerror', (error) => pageErrors.push(error.message));
        page.setDefaultTimeout(10_000);
        const open = async (path: string) => {
            const response = await page.goto(`${site.url}${path}`);
            assert.equal(response?.status(), 200, path);
        };

        await open(`/data?${new URLSearchParams({ q: question.question })}`);
        await page
            .getByText(
                'DFO holds aid, debt and development data there, with 900 variables from 12 publishers.',
            )
            .waitFor();
        await open(
            `/data?${new URLSearchParams({ s: editedLink, q: 'A different URL question' })}`,
        );
        await page.getByRole('heading', { name: originalQuestion }).waitFor();
        await page
            .getByText(
                'The question asks for no published statistic about a place, a population or a financial flow.',
            )
            .waitFor();
        await open(`/data?${new URLSearchParams({ spec: dataset, v: version })}`);
        await page.getByText(storedTitle, { exact: true }).first().waitFor();
        assert.equal(
            await page.getByRole('link', { name: 'Download CSV' }).getAttribute('href'),
            dataPath,
        );
        for (const archived of [false, true]) {
            archivedOnly = archived;
            const since = calls.length;
            await open(`/data?share=${share}`);
            await page.getByRole('heading', { name: storedTitle }).waitFor();
            const saved = page.getByRole('link', { name: 'Download saved file' });
            assert.equal(await saved.getAttribute('href'), `/s/${share}/download?part=0`);
            assert.equal(await page.getByRole('link', { name: 'Download CSV' }).count(), 0);
            const [download] = await Promise.all([page.waitForEvent('download'), saved.click()]);
            assert.equal(await readFile(await download.path(), 'utf8'), csv);
            assert.ok(calls.slice(since).includes(`GET ${archivePath}`));
            assert.ok(!calls.slice(since).includes(`GET ${dataPath}`));
        }
        const sinceStandalone = calls.length;
        await open(`/data?${new URLSearchParams({ spec: dataset, v: version })}`);
        const savedVersion = page.getByRole('link', { name: 'Download saved file' });
        assert.equal(
            await savedVersion.getAttribute('href'),
            `/api/version-download/${dataset}/${version}`,
        );
        assert.deepEqual(calls.slice(sinceStandalone), [`GET ${factsPath}`]);
        const [download] = await Promise.all([page.waitForEvent('download'), savedVersion.click()]);
        assert.equal(await readFile(await download.path(), 'utf8'), csv);
        assert.deepEqual(calls.slice(sinceStandalone), [
            `GET ${factsPath}`,
            `GET ${factsPath}`,
            `GET ${archiveDownloadPath}`,
        ]);
        archivedOnly = false;

        const legacyFile = await siteGet(
            `/api/studio/components/${card}/revisions/3/data?format=csv&bundle=false`,
        );
        assert.equal(legacyFile.status(), 200);
        assert.equal(await legacyFile.text(), csv);
        assert.equal(
            legacyFile.headers()['content-disposition'],
            'attachment; filename="saved.csv"',
        );

        const moved = await siteGet(`/api/datasets/${dataset}/${version}`, {
            maxRedirects: 0,
        });
        assert.equal(moved.status(), 308);
        assert.equal(moved.headers().location, factsPath);
        for (const path of [
            `/api/v1/datasets/${dataset}/${version}?format=csv`,
            '/api/graph/documentation/dc/base/WDI',
            `/api/presentation/components/${card}/revisions/3/data?format=csv`,
        ]) {
            const gone = await siteGet(path);
            assert.equal(gone.status(), 410, path);
            assert.equal((await gone.json()).code, 'route_removed');
        }

        assert.equal(
            await page.evaluate(async () => (await fetch('/api/graph-explorer/schema')).status),
            401,
        );
        const create = () =>
            page.evaluate(
                async (body) => {
                    const response = await fetch('/api/share', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify(body),
                    });
                    return { status: response.status, body: (await response.json()) as unknown };
                },
                {
                    kind: 'search',
                    identity_version: 2,
                    mode: 'snapshot',
                    query: storedTitle,
                    parts: [{ partIndex: 0, dataset, version }],
                },
            );
        const takeDown = (id: string) =>
            page.evaluate(
                async (shareId) =>
                    (await fetch(`/api/share/${shareId}`, { method: 'DELETE' })).status,
                id,
            );

        assert.deepEqual(await create(), { status: 200, body: { id: guestShare } });
        assert.equal(await takeDown(guestShare), 401);
        await guest.addCookies([{ ...reader.cookie, url: site.url }]);
        assert.deepEqual(await create(), { status: 200, body: { id: ownerShare } });
        assert.equal(await takeDown(ownerShare), 204);
        assert.equal(writers.length, 2);
        assert.match(writers[0] ?? '', /^ip:/);
        assert.match(writers[1] ?? '', /^user:/);
        const schema = await page.evaluate(async () => {
            const response = await fetch('/api/graph-explorer/schema');
            return { status: response.status, body: (await response.json()) as unknown };
        });
        assert.equal(schema.status, 200);
        assert.deepEqual(schema.body, schemaBody());
        assert.deepEqual(pageErrors, []);
        for (const required of [
            'GET /internal/search/catalogue',
            'GET /internal/search/catalogue?place=country%2FKEN',
            'POST /v2/search/resolve',
            'POST /internal/search/restore',
            `GET /internal/presentation/shares/${share}`,
            `GET ${archivePath}`,
            'GET /internal/graph/schema',
        ]) {
            assert.ok(calls.includes(required), `The browser journey never reached ${required}`);
        }
    },
);
