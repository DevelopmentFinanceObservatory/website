import assert from 'node:assert/strict';
import test from 'node:test';

import refs from '../_data/refs.json' with { type: 'json' };

import { type Lookups, readDefinitions, readLive } from './build.ts';
import { definitionsFromNodes, NODE_IDS, OECD_QUOTES } from './definitions.ts';
import { DEFINITIONS, OFFER } from './testFixture.ts';

import { createLane, type Lane } from '#lib/pacing.ts';

/** The graph nodes as `GET /v2/graph/node` answers for the fixture's definitions. */
const NODES = DEFINITIONS.filter(({ source }) => source === 'graph').map(
    ({ id, label, description }) => ({
        id,
        kind: 'concept',
        // The graph gives Nominal no name, so DFO's label is its id.
        label: id === 'Nominal' ? id : label,
        origin: 'dfo',
        description,
    }),
);

/** The fixture's offer as the items of a dataset's currency options. */
const CURRENCIES = OFFER.currencies.map(({ code, noun, baseYears }) => ({
    kind: 'currency',
    id: code,
    label: noun,
    current: { coverage: { from: 2015, to: 2025 }, active: code === 'USD' },
    constant: {
        coverage: { from: 2015, to: 2025 },
        base_years: [{ from: baseYears!.min, to: baseYears!.max }],
        base_year: 2024,
        active: false,
    },
    edits: [],
}));

type Asked = { path: string; params: Record<string, unknown> };

/** A client that answers the graph lookup from NODES and each currency list with two pages of
 *  CURRENCIES, or `answer`, recording each call. */
const stubClient = (answer?: { status: number; body: unknown }) => {
    const asked: Asked[] = [];
    const reply = ({ path, params }: Asked): unknown => {
        if (path.startsWith('/graph/node?')) {
            const ids = new URLSearchParams(path.split('?')[1]).getAll('id');

            return {
                mode: 'batch',
                items: ids.map(
                    (id) => NODES.find((node) => node.id === id) ?? { id, status: 'not_held' },
                ),
            };
        }

        return params.page_token === undefined
            ? { items: CURRENCIES.slice(0, 5), partial: false, next_page_token: 'next' }
            : { items: CURRENCIES.slice(5), partial: false };
    };
    const client = {
        request: async (_method: string, path: string, options: { params?: Asked['params'] }) => {
            const call = { path, params: options.params ?? {} };

            asked.push(call);

            return {
                status: answer?.status ?? 200,
                json: () => answer?.body ?? reply(call),
            };
        },
    } as unknown as Lookups; // the part of a response the lookups read

    return { client, asked };
};

test('the definitions are one lookup of the graph nodes in order, then the OECD quotes', async () => {
    const { client, asked } = stubClient();

    assert.deepEqual(await readDefinitions(client, createLane(1)), DEFINITIONS);
    assert.deepEqual(asked, [
        { path: `/graph/node?${NODE_IDS.map((id) => `id=${id}`).join('&')}`, params: {} },
    ]);
    assert.deepEqual(
        DEFINITIONS.filter(({ source }) => source === 'oecd'),
        OECD_QUOTES,
    );
});

test('a graph node with no description, or no name and no written label, is refused', () => {
    assert.throws(() => definitionsFromNodes([{ id: 'Gross', label: 'gross', description: '' }]));
    assert.throws(() => definitionsFromNodes([{ id: 'Net', label: 'Net', description: 'Net.' }]));
    assert.throws(() => definitionsFromNodes([{ id: 'Net' }]));
});

test("the offer is every page of each series' currency options", async () => {
    const { client, asked } = stubClient();
    const live = await readLive(client, refs.data, createLane(1));

    assert.equal(live.series.length, 9);
    assert.deepEqual(
        asked.map(({ path }) => path).toSorted(),
        live.series
            .flatMap(({ dataset }) => Array(2).fill(`/datasets/${dataset}/options`))
            .toSorted(),
    );
    assert.deepEqual(live.offer, OFFER);
});

test('an answer other than 200, or a list cut short, fails the offer', async () => {
    for (const answer of [
        { status: 302, body: {} },
        { status: 200, body: { items: CURRENCIES, partial: true } },
    ]) {
        await assert.rejects(readLive(stubClient(answer).client, refs.data, createLane(1)));
    }
});

test('the graph lookup and the currency options run in the lane given', async () => {
    const { client, asked } = stubClient();
    const inner = createLane(1);
    let ran = 0;
    const lane: Lane = {
        run: (task, signal) => {
            ran += 1;

            return inner.run(task, signal);
        },
    };

    await readDefinitions(client, lane);
    await readLive(client, refs.data, lane);

    assert.equal(ran, asked.length);
    assert.equal(ran, 1 + 9 * 2);
});
