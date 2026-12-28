import assert from 'node:assert/strict';
import test from 'node:test';

import { Client } from '@developmentfinance/client';
import { DfoTimeoutError } from '@developmentfinance/client/errors';
import type { Row } from '@developmentfinance/client/types';

import { citationLine } from './citation.ts';
import {
    type Fetcher,
    type LiveSource,
    READ_CONCURRENCY,
    readSources,
    type Ref,
    RowsLeftOutError,
    sourceOf,
    STORED_TIMEOUT_MS,
} from './liveRead.ts';
import { createLane, pacer } from './pacing.ts';
import { createService, specId, versionId } from './testService.mts';
import { unitOf } from './unit.ts';
import { versionsRead } from './versions.ts';

const [BASE, DERIVED] = [specId('a'), specId('b')];
const [FIRST, CALCULATED] = [versionId('c'), versionId('d')];

const refs: Record<string, Ref> = {
    aid: { dataset: BASE, definition: { family: 'aid' } },
    'aid/total': { dataset: DERIVED, definition: { inputs: { aid: BASE }, steps: [] } },
};

const valuesOf = (rows: Record<string, Row[]>) =>
    Object.values(rows).map((read) => read.map(({ value }) => value));

/** A client on a stand-in service that holds the base dataset and one derived from it. */
const served = (warnings: Parameters<typeof createService>[0]['warnings'] = {}) => {
    const service = createService({
        warnings,
        latest: { [BASE]: FIRST, [DERIVED]: CALCULATED },
        inputs: { [DERIVED]: { aid: { specId: BASE, contentVersion: FIRST } } },
    });
    const client = new Client({
        apiKey: false,
        dataApi: 'v2',
        fetch: service.fetch,
        maxRetries: 0,
    });

    return { client, ...service };
};

test('a read asks for the latest version of each dataset, then its rows, and a derived one for its facts', async () => {
    const { client, asked } = served();
    const sources = { aid: sourceOf(refs, 'aid'), total: sourceOf(refs, 'aid/total') };

    assert.deepEqual(sources, {
        aid: { dataset: BASE },
        total: { dataset: DERIVED, inputs: { aid: BASE } },
    });

    const { rows, reads } = await readSources(sources, { client, lane: createLane(1) });

    assert.deepEqual(valuesOf(rows), [
        [100, 200],
        [100, 200],
    ]);
    assert.deepEqual(
        asked.map(({ route }) => route),
        [
            `POST /v2/datasets/${BASE}/versions`,
            `GET /v2/datasets/${BASE}/versions/${FIRST}/data`,
            'GET https://storage.googleapis.com/dfo/rows.parquet',
            `POST /v2/datasets/${DERIVED}/versions`,
            `GET /v2/datasets/${DERIVED}/versions/${CALCULATED}/data`,
            'GET https://storage.googleapis.com/dfo/rows.parquet',
            `GET /v2/datasets/${DERIVED}/versions/${CALCULATED}`,
        ],
    );
    assert.deepEqual(asked[0]?.body, {});
    assert.ok(asked.every(({ headers }) => !headers.has('authorization')));
    // Both reads rest on the base dataset's one version.
    assert.deepEqual(versionsRead(sources, reads), {
        aid: [{ specId: BASE, contentVersion: FIRST }],
        total: [{ specId: BASE, contentVersion: FIRST }],
    });
});

test("a read that asks for its facts is cited by its version's sources and the year of its data", async () => {
    const { client } = served();
    const { reads } = await readSources(
        { aid: { ...sourceOf(refs, 'aid'), facts: true } },
        { client },
    );

    assert.equal(
        citationLine(reads.aid),
        'OECD DAC2a (2026), via the Development Finance Observatory',
    );
    assert.throws(() => citationLine({ ...reads.aid, facts: null }));
});

test("a row's unit is its currency, prices and base year, converted by DFO or as published", () => {
    for (const [unit, unit_label, expected] of [
        ['USD', 'Current US dollars', { currency: 'USD', prices: 'current', baseYear: null }],
        [
            'USD',
            'Constant 2023 US dollars',
            { currency: 'USD', prices: 'constant', baseYear: 2023 },
        ],
        [
            '{"base_year":2024,"currency":"EUR","prices":"constant"}',
            'Constant 2024 euros',
            { currency: 'EUR', prices: 'constant', baseYear: 2024 },
        ],
        ['Percent', 'Percent', null],
        [null, null, null],
    ] as const) {
        assert.deepEqual(unitOf({ unit, unit_label }), expected, String(unit_label));
    }
});

const source: LiveSource = { dataset: BASE };

type Options = { signal?: AbortSignal; timeout?: number };

/** A client whose fetches run `answer` with how many came before, recording each. */
const stubClient = (answer: (index: number) => Promise<void> | void) => {
    const calls: Options[] = [];
    const client = {
        fetch: async (_target: unknown, options: Options) => {
            calls.push(options);
            await answer(calls.length - 1);

            return { warnings: [], toRows: async () => [{ value: calls.length }] };
        },
    };

    // The stand-in implements only `fetch`, and returns dataset stubs.
    return { calls, client: client as unknown as Fetcher };
};

test('a read that fails rejects with that error', async () => {
    const timedOut = new DfoTimeoutError({ code: 'deadline_exceeded', status: null });
    const failing = stubClient(() => {
        throw timedOut;
    });

    await assert.rejects(readSources({ a: source }, failing), (error) => error === timedOut);
    assert.equal(failing.calls[0]?.timeout, STORED_TIMEOUT_MS);
});

test('a version that lacks rows is refused, unless its source expects the warning', async () => {
    const counts = { step: 'total', input: 'aid', present: 40, expected: 100 };
    const { client } = served({
        [BASE]: [
            { code: 'coverage_below_scope', severity: 'warn', detail: 'No data for 2 places.' },
        ],
        [DERIVED]: [
            {
                code: 'combinations_missing',
                severity: 'warn',
                detail: '40 of 100.',
                params: counts,
            },
            { code: 'deflator_missing_omitted', severity: 'warn', detail: '1 entity.' },
        ],
    });
    const total = (...expects: NonNullable<LiveSource['expects']>) =>
        readSources({ total: sourceOf(refs, 'aid/total', expects) }, { client });

    // The source holds nothing for some places of the definition, which leaves out no row.
    await assert.doesNotReject(readSources({ aid: sourceOf(refs, 'aid') }, { client }));
    await assert.rejects(
        total('combinations_missing'),
        (error) =>
            error instanceof RowsLeftOutError &&
            error.dataset === DERIVED &&
            assert.deepEqual(error.codes, ['deflator_missing_omitted']) === undefined,
    );

    const { reads } = await total('combinations_missing', 'deflator_missing_omitted');

    assert.deepEqual(reads.total.facts?.warnings.combinations_missing, counts);
});

test('an id that is no dataset is refused before any request', async () => {
    const { calls, client } = stubClient(() => {});

    await assert.rejects(readSources({ a: { dataset: 'ops_x' } }, { client }));
    assert.equal(calls.length, 0);
    assert.throws(() => sourceOf(refs, 'oof'), /holds no oof/);
});

test('reads at most READ_CONCURRENCY at once, and starts none after one fails', async () => {
    const sources = Object.fromEntries(
        Array.from({ length: READ_CONCURRENCY * 3 }, (_, index) => [`r${index}`, source]),
    );
    let running = 0;
    let most = 0;
    const { calls, client } = stubClient(async (index) => {
        running += 1;
        most = Math.max(most, running);
        await new Promise((resolve) => setTimeout(resolve, 1));
        running -= 1;

        if (index === 0) {
            throw new Error('read failed');
        }
    });

    await assert.rejects(readSources(sources, { client }), /read failed/);
    // Reads that would start after the failure have time to.
    await new Promise((resolve) => setTimeout(resolve, 20));

    assert.equal(most, READ_CONCURRENCY);
    assert.ok(calls.length < READ_CONCURRENCY * 2, `${calls.length} reads started`);
});

test("waits for the page pacer's slots, which other requests hold", async () => {
    let release = () => {};
    const held = new Promise<void>((resolve) => {
        release = resolve;
    });
    const holders = Array.from({ length: READ_CONCURRENCY }, () => pacer.run(() => held));
    const { calls, client } = stubClient(() => {});
    const read = readSources({ a: source }, { client });

    await new Promise((resolve) => setTimeout(resolve, 5));
    assert.equal(calls.length, 0);

    release();
    await Promise.all(holders);
    assert.deepEqual(valuesOf((await read).rows), [[1]]);
});

test('the default client reads the production API anonymously, through the pacer', async () => {
    const real = globalThis.fetch;
    const { fetch, asked } = createService({ latest: { [BASE]: FIRST } });

    globalThis.fetch = fetch;

    try {
        await readSources({ a: source });
    } finally {
        globalThis.fetch = real;
    }

    assert.equal(asked[0]?.route, `POST /v2/datasets/${BASE}/versions`);
    assert.equal(asked[0]?.headers.has('authorization'), false);
    assert.equal(pacer.allowance('versions')?.remaining, 59);
});
