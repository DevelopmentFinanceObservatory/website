import assert from 'node:assert/strict';
import test, { beforeEach } from 'node:test';

// Before graph.ts, which loads next/cache.
import { nextCache } from '../../test/nextCacheStub.ts';
import '../../test/serverModules.ts';

import {
    loadDatasetRef,
    loadSourceDoc,
    loadSources,
    toCard,
    type SourceCatalogueEntry,
    type SourceDataset,
} from '../graph.ts';
import { apisReplies, problemReply } from '../../test/contractBodies.ts';
import { wholeCatalogueBody } from '../../search/test/fixtures/catalogue-bodies.ts';

const { GET: availabilitySources } =
    await import('../../../app/api/data-availability/sources/route.ts');
const { GET: availabilityCounts } =
    await import('../../../app/api/data-availability/counts/route.ts');
const { GET: sourceDocumentation } = await import('../../../app/api/source-doc/[...dcid]/route.ts');

// graph.ts reads its API origin at call time; every fetch below is mocked.
process.env.SEARCH_API_BASE = 'https://apis.example.org';

// Each test starts with an empty read cache.
beforeEach(nextCache.clear);

// loadSources remembers a failed catalogue read across tests. Every test that
// calls it mocks Date from this clock, which starts far enough ahead of any
// earlier test's failure for that memory to have lapsed.
let now = 1_800_000_000_000;

beforeEach(() => {
    now += 120_000;
});

const json = (body: unknown, status = 200): Response =>
    new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
    });

const IDS: SourceDataset = {
    ref: 'dc/d/WorldBank_InternationalDebtStatistics',
    label: 'World Bank International Debt Statistics (IDS)',
    description: 'External debt stocks and flows for low- and middle-income countries.',
    license_type: 'CC BY 4.0',
    update_cadence: 'Annual',
    years_covered: '1970-2023',
    source_url: 'https://datatopics.worldbank.org/debt/ids/',
    provenances: [
        {
            ref: 'provenance/WorldBankInternationalDebtStatistics',
            label: 'World Bank International Debt Statistics',
        },
    ],
};

const WDI: SourceDataset = {
    ref: 'dc/d/WorldBank_WorldDevelopmentIndicators',
    label: 'World Development Indicators',
    description: null,
    license_type: null,
    update_cadence: null,
    years_covered: null,
    source_url: null,
    provenances: [{ ref: 'dc/base/WorldBank_WDI', label: 'WorldBank_WDI' }],
};

const WORLD_BANK: SourceCatalogueEntry = {
    source: { ref: 'dc/s/WorldBank', label: 'World Bank' },
    data_commons: { id: 'dfo', label: 'Development Finance Observatory' },
    datasets: [IDS, WDI],
    exclusions: [],
};

// A UN agency provenance is its own Source and Dataset, and the catalogue
// carries no card facts for it.
const WFP_OWN: SourceDataset = {
    ref: 'un/wfp',
    label: 'World Food Programme',
    description: null,
    license_type: null,
    update_cadence: null,
    years_covered: null,
    source_url: null,
    provenances: [{ ref: 'un/wfp', label: 'World Food Programme' }],
};

const WFP: SourceCatalogueEntry = {
    source: { ref: 'un/wfp', label: 'World Food Programme' },
    data_commons: { id: 'un_system', label: 'UN System Data Commons' },
    datasets: [WFP_OWN],
    exclusions: [],
};

test('toCard takes the facts from the Dataset row and the publisher and origin from its entry', () => {
    assert.deepEqual(toCard(WORLD_BANK, IDS), {
        id: 'dc/d/WorldBank_InternationalDebtStatistics',
        title: 'World Bank International Debt Statistics (IDS)',
        family: 'dc/s/WorldBank',
        publisher: 'World Bank',
        dataCommons: { id: 'dfo', label: 'Development Finance Observatory' },
        origin: 'World Bank via DFO',
        description: 'External debt stocks and flows for low- and middle-income countries.',
        chips: [
            { kind: 'licence', label: 'CC BY 4.0' },
            { kind: 'currency', label: 'Annual' },
            { kind: 'coverage', label: '1970-2023' },
        ],
        href: 'https://datatopics.worldbank.org/debt/ids/',
        tier: 'full',
    });
});

test('toCard omits the chips whose field is empty and keeps the others in order', () => {
    const card = toCard(WORLD_BANK, { ...IDS, license_type: null, years_covered: '2000-2020' });

    assert.deepEqual(card.chips, [
        { kind: 'currency', label: 'Annual' },
        { kind: 'coverage', label: '2000-2020' },
    ]);
});

test('toCard links only an http or https source_url', () => {
    const href = (source_url: string | null) => toCard(WORLD_BANK, { ...IDS, source_url }).href;

    assert.equal(href('http://example.org/x'), 'http://example.org/x');
    assert.equal(href('javascript:alert(1)'), null);
    assert.equal(href('ftp://example.org/x'), null);
    assert.equal(href(''), null);
    assert.equal(href(null), null);
});

test('toCard makes a stub card with no chips or link when the row has no facts', () => {
    const card = toCard(WORLD_BANK, WDI);

    assert.equal(card.tier, 'stub');
    assert.equal(card.family, 'dc/s/WorldBank');
    assert.equal(card.publisher, 'World Bank');
    assert.equal(card.description, null);
    assert.deepEqual(card.chips, []);
    assert.equal(card.href, null);
});

test("toCard credits a UN agency's own Dataset with its origin alone", () => {
    const card = toCard(WFP, WFP_OWN);

    assert.equal(card.origin, 'via UN System Data Commons');
    assert.equal(card.family, 'un/wfp');
    assert.equal(card.tier, 'stub');
    assert.deepEqual(card.chips, []);
});

test('loadSources reads the catalogue once and makes a card per Dataset in its order', async (t) => {
    t.mock.timers.enable({ apis: ['Date'], now });

    const fetchMock = t.mock.method(globalThis, 'fetch', async () =>
        json({ sources: [WFP, WORLD_BANK] }),
    );

    const cards = await loadSources();

    assert.equal(fetchMock.mock.callCount(), 1);
    assert.match(String(fetchMock.mock.calls[0].arguments[0]), /\/api\/graph\/sources$/);
    assert.deepEqual(
        cards.map((card) => card.id),
        ['un/wfp', IDS.ref, WDI.ref],
    );
});

// The retry waits RETRY_DELAY_MS on the global setTimeout. Mock timers let a
// test observe the wait, so the second read only happens after the tick.
const flush = () => new Promise((resolve) => setImmediate(resolve));

test('loadSources retries the catalogue once after a 503 or 504, once the delay has passed', async (t) => {
    t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now });

    for (const status of [503, 504]) {
        nextCache.clear();

        const fetchMock = t.mock.method(globalThis, 'fetch', async () =>
            fetchMock.mock.callCount() === 0
                ? json({ code: 'upstream_unavailable' }, status)
                : json({ sources: [{ ...WORLD_BANK, datasets: [IDS] }] }),
        );

        const pending = loadSources();

        await flush();
        assert.equal(fetchMock.mock.callCount(), 1);
        t.mock.timers.tick(999);
        await flush();
        assert.equal(fetchMock.mock.callCount(), 1);
        t.mock.timers.tick(1);

        const cards = await pending;

        assert.equal(fetchMock.mock.callCount(), 2);
        assert.deepEqual(
            cards.map((card) => card.id),
            [IDS.ref],
        );
        fetchMock.mock.restore();
    }
});

test('loadSources throws after a second 503, having read the catalogue twice', async (t) => {
    t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now });

    const fetchMock = t.mock.method(globalThis, 'fetch', async () =>
        json({ code: 'upstream_unavailable' }, 503),
    );
    const pending = assert.rejects(loadSources(), /HTTP 503/);

    await flush();
    t.mock.timers.tick(1000);
    await pending;
    assert.equal(fetchMock.mock.callCount(), 2);
});

test('every graph read is no-store with its own timeout signal, so Next does not dedupe the retry', async (t) => {
    t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now });

    const fetchMock = t.mock.method(globalThis, 'fetch', async () =>
        fetchMock.mock.callCount() === 0 ? json({}, 503) : json({ sources: [] }),
    );
    const pending = loadSources();

    await flush();
    t.mock.timers.tick(1000);
    await pending;
    await loadSourceDoc(IDS.ref);

    const signals = fetchMock.mock.calls.map(
        (call) => (call.arguments[1] as RequestInit | undefined)?.signal,
    );

    assert.equal(signals.length, 3);
    for (const signal of signals) {
        assert.ok(signal instanceof AbortSignal);
    }
    assert.notEqual(signals[0], signals[1]);
    for (const call of fetchMock.mock.calls) {
        assert.equal((call.arguments[1] as RequestInit).cache, 'no-store');
    }
});

test('a 200 answer is cached for an hour under its path and served without a second read', async (t) => {
    const fetchMock = t.mock.method(globalThis, 'fetch', async () => json({ gaps: [] }));

    await loadSourceDoc('dc/d/A');
    await loadSourceDoc('dc/d/A');
    await loadSourceDoc('dc/d/B');

    assert.equal(fetchMock.mock.callCount(), 2);
    assert.deepEqual(
        [...nextCache.stored.values()].map((entry) => entry.revalidate),
        [3600, 3600],
    );
});

test('a 404, a 5xx or a failed request is not cached, so the next call reads again', async (t) => {
    for (const answer of [
        async () => json({ code: 'node_not_held' }, 404),
        async () => json({ code: 'pool_exhausted' }, 500),
        async (): Promise<Response> => {
            throw new TypeError('fetch failed');
        },
    ]) {
        const fetchMock = t.mock.method(globalThis, 'fetch', answer);

        await loadSourceDoc('dc/d/A').catch(() => null);
        await loadSourceDoc('dc/d/A').catch(() => null);

        assert.equal(fetchMock.mock.callCount(), 2);
        assert.equal(nextCache.stored.size, 0);
        fetchMock.mock.restore();
    }
});

test('loadSources does not retry a 500', async (t) => {
    t.mock.timers.enable({ apis: ['Date'], now });

    const fetchMock = t.mock.method(globalThis, 'fetch', async () => json({ code: 'boom' }, 500));

    await assert.rejects(loadSources(), /HTTP 500/);
    assert.equal(fetchMock.mock.callCount(), 1);
});

test('callers that arrive during one catalogue read share it', async (t) => {
    t.mock.timers.enable({ apis: ['Date'], now });

    let answer: ((res: Response) => void) | undefined;
    const fetchMock = t.mock.method(
        globalThis,
        'fetch',
        () =>
            new Promise<Response>((resolve) => {
                answer = resolve;
            }),
    );

    const first = loadSources();
    const second = loadSources();

    await flush();
    assert.equal(fetchMock.mock.callCount(), 1);
    answer!(json({ sources: [WFP] }));

    assert.deepEqual(
        (await first).map((card) => card.id),
        ['un/wfp'],
    );
    assert.deepEqual(
        (await second).map((card) => card.id),
        ['un/wfp'],
    );
    assert.equal(fetchMock.mock.callCount(), 1);
});

test('a failed catalogue read is rethrown without a read for 15 s, then read again', async (t) => {
    t.mock.timers.enable({ apis: ['Date'], now });

    const fetchMock = t.mock.method(globalThis, 'fetch', async () =>
        fetchMock.mock.callCount() === 0 ? json({ code: 'boom' }, 500) : json({ sources: [WFP] }),
    );

    const failure = await loadSources().catch((error: unknown) => error);

    assert.match(String(failure), /HTTP 500/);

    // Within the 15 s every caller gets the same error and the graph is not read.
    t.mock.timers.tick(14_999);
    await assert.rejects(loadSources(), (error) => error === failure);
    assert.equal(fetchMock.mock.callCount(), 1);

    // After it, the read goes out and its answer is served from then on.
    t.mock.timers.tick(1);
    assert.deepEqual(
        (await loadSources()).map((card) => card.id),
        ['un/wfp'],
    );
    assert.deepEqual(
        (await loadSources()).map((card) => card.id),
        ['un/wfp'],
    );
    assert.equal(fetchMock.mock.callCount(), 2);
});

test('loadDatasetRef gives a Dataset and each of its Provenances the Dataset as canonical reference', async (t) => {
    t.mock.timers.enable({ apis: ['Date'], now });
    t.mock.method(globalThis, 'fetch', async () => json({ sources: [WFP, WORLD_BANK] }));

    const cases: [string, string | null][] = [
        [WDI.ref, WDI.ref],
        ['dc/base/WorldBank_WDI', WDI.ref],
        ['dcid:dc/base/WorldBank_WDI', WDI.ref],
        ['provenance/WorldBankInternationalDebtStatistics', IDS.ref],
        ['un/wfp', 'un/wfp'],
        ['dc/base/NotInTheCatalogue', null],
    ];

    for (const [dcid, expected] of cases) {
        assert.equal(await loadDatasetRef(dcid), expected, dcid);
    }
});

test('loadDatasetRef shares the catalogue read loadSources makes', async (t) => {
    t.mock.timers.enable({ apis: ['Date'], now });

    let answer: ((res: Response) => void) | undefined;
    const fetchMock = t.mock.method(
        globalThis,
        'fetch',
        () =>
            new Promise<Response>((resolve) => {
                answer = resolve;
            }),
    );

    const cards = loadSources();
    const ref = loadDatasetRef('dc/base/WorldBank_WDI');

    await flush();
    answer!(json({ sources: [WORLD_BANK] }));

    assert.equal((await cards).length, 2);
    assert.equal(await ref, WDI.ref);
    assert.equal(fetchMock.mock.callCount(), 1);
});

test('loadDatasetRef gives null for 15 s after a failed catalogue read, without reading', async (t) => {
    t.mock.timers.enable({ apis: ['Date'], now });
    t.mock.method(console, 'warn', () => {});

    const fetchMock = t.mock.method(globalThis, 'fetch', async () =>
        fetchMock.mock.callCount() === 0
            ? json({ code: 'boom' }, 500)
            : json({ sources: [WORLD_BANK] }),
    );

    await assert.rejects(loadSources(), /HTTP 500/);
    assert.equal(await loadDatasetRef(WDI.ref), null);
    assert.equal(fetchMock.mock.callCount(), 1);
});

test('a slow catalogue gives the page its document and no canonical reference after 1.5 s', async (t) => {
    t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now });
    t.mock.method(console, 'warn', () => {});
    let answer: ((res: Response) => void) | undefined;

    t.mock.method(globalThis, 'fetch', (url: string) =>
        /\/sources$/.test(String(url))
            ? new Promise<Response>((resolve) => {
                  answer = resolve;
              })
            : Promise.resolve(json({ details: { name_of_source: 'WDI' }, gaps: [] })),
    );

    let settled = false;
    const page = Promise.all([loadSourceDoc(WDI.ref), loadDatasetRef(WDI.ref)]).finally(() => {
        settled = true;
    });

    await flush();
    t.mock.timers.tick(1_499);
    await flush();
    assert.equal(settled, false);
    t.mock.timers.tick(1);

    const [doc, datasetRef] = await page;

    assert.equal(doc?.details.name_of_source, 'WDI');
    assert.equal(datasetRef, null);

    // The read runs on past the deadline; answering it frees the shared read for later tests.
    answer!(json({ sources: [WORLD_BANK] }));
    assert.equal((await loadSources()).length, 2);
});

test('loadSourceDoc does not retry a 503', async (t) => {
    const fetchMock = t.mock.method(globalThis, 'fetch', async () => json({ code: 'busy' }, 503));

    await assert.rejects(loadSourceDoc(IDS.ref), /HTTP 503/);
    assert.equal(fetchMock.mock.callCount(), 1);
});

test('loadSourceDoc returns null for a dcid the graph does not hold', async (t) => {
    t.mock.method(globalThis, 'fetch', async () => json({ code: 'node_not_held' }, 404));

    assert.equal(await loadSourceDoc('dc/d/Missing'), null);
});

test('loadSourceDoc returns null for a node that is not a source', async (t) => {
    t.mock.method(globalThis, 'fetch', async () => json({ code: 'request_invalid' }, 400));

    assert.equal(await loadSourceDoc('Country/KEN'), null);
});

test('loadSourceDoc throws on a 5xx so the page errors rather than rendering a 404', async (t) => {
    t.mock.method(globalThis, 'fetch', async () => json({ code: 'pool_exhausted' }, 503));

    await assert.rejects(loadSourceDoc(IDS.ref), /HTTP 503/);
});

test('loadSourceDoc throws when the request itself fails', async (t) => {
    t.mock.method(globalThis, 'fetch', async () => {
        throw new TypeError('fetch failed');
    });

    await assert.rejects(loadSourceDoc(IDS.ref), (error: Error) => {
        assert.match(error.message, /failed/);
        assert.ok(error.cause instanceof TypeError);

        return true;
    });
});

test('loadSourceDoc strips a dcid: prefix', async (t) => {
    const fetchMock = t.mock.method(globalThis, 'fetch', async () =>
        json({ details: { name_of_source: 'IDS' }, gaps: [] }),
    );

    const doc = await loadSourceDoc(`dcid:${IDS.ref}`);

    assert.match(
        String(fetchMock.mock.calls[0].arguments[0]),
        /\/api\/graph\/documentation\/dc\/d\/WorldBank_InternationalDebtStatistics$/,
    );
    assert.deepEqual(doc, { details: { name_of_source: 'IDS' }, gaps: [], document_errors: [] });
});

test('loadSourceDoc gives a document that omits document_errors an empty list and keeps a served one', async (t) => {
    const served = [{ member: 'data_notes', line: 3, reason: 'empty_section' }];
    const bodies = [{ gaps: [] }, { gaps: [], document_errors: served }];

    t.mock.method(globalThis, 'fetch', async () => json(bodies.shift()));

    assert.deepEqual((await loadSourceDoc('dc/d/A'))?.document_errors, []);
    assert.deepEqual((await loadSourceDoc('dc/d/B'))?.document_errors, served);
});

test('loadSourceDoc keeps the slashes of a real dcid and encodes each segment', async (t) => {
    const fetchMock = t.mock.method(globalThis, 'fetch', async () => json({ gaps: [] }));

    await loadSourceDoc('dc/base/WorldBank_IDS');
    await loadSourceDoc('dc/d/A b&c');

    const urls = fetchMock.mock.calls.map((call) => String(call.arguments[0]));

    assert.match(urls[0] ?? '', /\/api\/graph\/documentation\/dc\/base\/WorldBank_IDS$/);
    assert.match(urls[1] ?? '', /\/api\/graph\/documentation\/dc\/d\/A%20b%26c$/);
});

test('loadSourceDoc refuses a dcid whose segment could redirect the read, without calling the API', async (t) => {
    const fetchMock = t.mock.method(globalThis, 'fetch', async () => json({ gaps: [] }));
    const unsafe = [
        '',
        '.',
        '..',
        'dc/../health',
        'dc//x',
        '/dc/x',
        'dc/x/',
        'dc/x?y=1',
        'dc/x#frag',
        'dc/%2E%2E/x',
        'dc\\x',
        'dcid:..',
    ];

    for (const dcid of unsafe) {
        assert.equal(await loadSourceDoc(dcid), null, JSON.stringify(dcid));
    }
    assert.equal(fetchMock.mock.callCount(), 0);
});

/** A source root as a v2 browse page lists it. */
const sourceRoot = (id: string) => ({ id, kind: 'source', label: id, origin: 'dfo' });

/** `entry` as `/v2` states it, with the origin of each dataset and provenance. */
function v2Entry(entry: SourceCatalogueEntry) {
    const origin = entry.data_commons.id;
    const datasets = entry.datasets.map((dataset) => ({
        ...dataset,
        origin,
        provenances: dataset.provenances.map((provenance) => ({ ...provenance, origin })),
    }));

    return { ...entry, datasets };
}

test('v2 source pages walk all source roots and keep catalogue card metadata', async (t) => {
    t.mock.timers.enable({ apis: ['Date'], now });
    process.env.V2_GRAPH_ENABLED = 'true';
    t.after(() => delete process.env.V2_GRAPH_ENABLED);
    const fetchMock = t.mock.method(
        globalThis,
        'fetch',
        apisReplies(async (url: string) => {
            const path = new URL(url);

            assert.equal(path.pathname, '/v2/graph/node');
            assert.equal(path.searchParams.get('kind'), 'source');

            return path.searchParams.has('page_token')
                ? json({
                      mode: 'browse',
                      kind: 'source',
                      items: [{ ...sourceRoot(WFP.source.ref), catalogue: v2Entry(WFP) }],
                  })
                : json({
                      mode: 'browse',
                      kind: 'source',
                      items: [
                          { ...sourceRoot(WORLD_BANK.source.ref), catalogue: v2Entry(WORLD_BANK) },
                      ],
                      next_page_token: 'rest',
                  });
        }),
    );

    const cards = await loadSources();

    assert.deepEqual(cards, [
        toCard(WORLD_BANK, IDS),
        toCard(WORLD_BANK, WDI),
        toCard(WFP, WFP_OWN),
    ]);
    assert.equal(fetchMock.mock.callCount(), 2);
    assert.equal(await loadDatasetRef(WDI.provenances[0]!.ref), WDI.ref);
    const response = await availabilitySources();
    assert.equal(response.status, 200);
    assert.deepEqual((await response.json()).sources, [
        { label: 'World Bank', count: 2 },
        { label: 'World Food Programme', count: 1 },
    ]);
    assert.equal(fetchMock.mock.callCount(), 2);
});

test('v2 source details read the nested document and do not cache a cut read', async (t) => {
    t.mock.timers.enable({ apis: ['Date'], now });
    process.env.V2_GRAPH_ENABLED = 'true';
    t.after(() => delete process.env.V2_GRAPH_ENABLED);
    const fetchMock = t.mock.method(
        globalThis,
        'fetch',
        apisReplies(async (url: string, init?: RequestInit) => {
            const path = new URL(url);

            assert.equal(init?.redirect, 'error');
            assert.equal(path.pathname, '/v2/graph/node/detail');
            assert.equal(path.searchParams.get('id'), IDS.ref);

            return new Response(
                JSON.stringify({
                    id: IDS.ref,
                    kind: 'source',
                    label: 'IDS',
                    origin: 'dfo',
                    documentation: {
                        details: { name_of_source: 'IDS' },
                        licence: { type: 'CC BY 4.0' },
                        scope_and_units: {},
                        methodology: {},
                        data_notes: [],
                        usage: {},
                        transformation_log: [],
                        version_history: [],
                        document_errors: [],
                        gaps: [],
                    },
                }),
                { headers: { 'cache-control': 'no-store', 'content-type': 'application/json' } },
            );
        }),
    );

    const answer = await sourceDocumentation(new Request('https://site.test'), {
        params: Promise.resolve({ dcid: IDS.ref.split('/') }),
    });
    assert.equal(answer.status, 200);
    assert.equal((await answer.json()).name, 'IDS');
    // The page reads the licence under the documentation door's member name.
    assert.equal((await loadSourceDoc(IDS.ref))?.license.type, 'CC BY 4.0');
    assert.equal(fetchMock.mock.callCount(), 2);
});

test('documentation misses and availability failures stay on the v2 services', async (t) => {
    process.env.V2_GRAPH_ENABLED = 'true';
    process.env.V2_SEARCH_ENABLED = 'true';
    process.env.V2_VERSIONS_ENABLED = 'true';
    process.env.LIVE_REFRESH_PRINCIPAL = 'site-test-proof';
    t.after(() => {
        delete process.env.V2_GRAPH_ENABLED;
        delete process.env.V2_SEARCH_ENABLED;
        delete process.env.V2_VERSIONS_ENABLED;
        delete process.env.LIVE_REFRESH_PRINCIPAL;
    });
    t.mock.method(console, 'error', () => {});
    t.mock.method(console, 'warn', () => {});
    const requests: string[] = [];
    const emptyOrigin = { indicators: 0, datasets: 0, publishers: 0 };
    const { indicators, datasets, publishers } = wholeCatalogueBody.counts;
    let counts = () =>
        Response.json({
            ...wholeCatalogueBody,
            counts: {
                ...wholeCatalogueBody.counts,
                by_origin: {
                    dfo: { indicators, datasets, publishers },
                    data_commons: emptyOrigin,
                    un: emptyOrigin,
                },
            },
        });
    t.mock.method(
        globalThis,
        'fetch',
        apisReplies(async (url: string, options?: RequestInit) => {
            const path = new URL(url);
            requests.push(path.pathname);
            if (path.pathname === '/v2/graph/node/detail') {
                assert.equal(options?.redirect, 'error');
                return problemReply(404, 'not_found');
            }
            assert.equal(path.pathname, '/internal/search/catalogue');
            assert.equal(new Headers(options?.headers).get('x-dfo-principal'), 'site-test-proof');
            return counts();
        }),
    );

    const missing = await sourceDocumentation(new Request('https://site.test'), {
        params: Promise.resolve({ dcid: ['dc', 'd', 'Unknown'] }),
    });
    assert.equal(missing.status, 404);
    assert.equal((await missing.json()).code, 'not_found');
    const good = await availabilityCounts();
    assert.equal(good.status, 200);
    assert.deepEqual((await good.json()).counts, wholeCatalogueBody.counts);
    nextCache.clear();
    counts = () => problemReply(503, 'service_unavailable');
    assert.equal((await availabilityCounts()).status, 503);
    assert.deepEqual(requests, [
        '/v2/graph/node/detail',
        ...Array(2).fill('/internal/search/catalogue'),
    ]);
});
