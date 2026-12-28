// Everything the page shows from DFO, as the build reads it before `next build`
// (lib/buildData.ts): the 19 DAC1 reads of refs.json at DFO's latest versions
// (lib/buildRead.ts), with the versions recorded for the browser's check (`readChecked`), the
// graph nodes the definitions come from, and the currencies DFO converts the series to. Any failed
// read or refused answer fails the build, so production keeps the last good deploy. Runs on the
// server only; the client components take the result as props.
import type { Client } from '@developmentfinance/client';

import refs from '../_data/refs.json' with { type: 'json' };
import type { Definition, LiveData } from '../_data/types.ts';

import { definitionsFromNodes, type GraphDefinition, NODE_IDS } from './definitions.ts';
import {
    type BuiltCounts,
    countsSources,
    deriveCounts,
    READ_KEYS,
    type ReadKey,
} from './derive.ts';
import { offerFromOptions, seriesFromRefs } from './live.ts';

import {
    type BuildPage,
    type BuildReadOptions,
    buildLane,
    type CheckedRead,
    createBuildClient,
    readChecked,
} from '#lib/buildRead.ts';
import type { Ref } from '#lib/liveRead.ts';
import type { Lane } from '#lib/pacing.ts';

const PAGE = 'oda-counts';

/** How long the graph lookup and each page of currency options may take, retries included. */
const LOOKUP_TIMEOUT_MS = 120_000;

/** The most options one page lists. */
const PAGE_SIZE = 500;

export type Built = {
    counts: CheckedRead<ReadKey, BuiltCounts>;
    definitions: Definition[];
    /** The series' datasets and the offer, for the reader's currency picks. */
    live: LiveData;
};

/** The part of a client the lookups and the offer use. */
export type Lookups = Pick<Client, 'request'>;

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value);

/** One page of items from a GET of `path`, run in `lane`.
 *  @throws When the answer holds no items. */
const itemsAt = async (
    client: Lookups,
    lane: Lane,
    path: string,
    params: Record<string, string | number> = {},
): Promise<{ items: unknown[]; body: Record<string, unknown> }> => {
    const response = await lane.run(() =>
        client.request('GET', path, { params, timeout: LOOKUP_TIMEOUT_MS }),
    );
    const body: unknown = response.json();

    if (response.status !== 200 || !isRecord(body) || !Array.isArray(body.items)) {
        throw new Error(`GET ${path} answered ${response.status}, with no items.`);
    }

    return { items: body.items, body };
};

/** The definitions, from one lookup of the graph nodes in NODE_IDS, which DFO answers in their
 *  order. A node DFO does not hold has no description, which `definitionsFromNodes` refuses. */
export const readDefinitions = async (client: Lookups, lane: Lane): Promise<Definition[]> => {
    // One `id` a node, which the client's `params` cannot repeat.
    const query = new URLSearchParams(NODE_IDS.map((id) => ['id', id]));
    const { items } = await itemsAt(client, lane, `/graph/node?${query}`);

    return definitionsFromNodes(
        NODE_IDS.map((id, index): GraphDefinition => {
            const item = items[index];

            return isRecord(item) && item.id === id ? { ...item, id } : { id };
        }),
    );
};

/** Every currency option of `dataset`, page by page.
 *  @throws When DFO left some out. */
const currencyOptions = async (
    client: Lookups,
    lane: Lane,
    dataset: string,
): Promise<unknown[]> => {
    const found: unknown[] = [];
    let token: string | undefined;

    do {
        const { items, body } = await itemsAt(client, lane, `/datasets/${dataset}/options`, {
            axis: 'currency',
            page_size: PAGE_SIZE,
            ...(token !== undefined && { page_token: token }),
        });

        if (body.partial === true) {
            throw new Error(`DFO lists only part of the currencies ${dataset} converts to.`);
        }

        found.push(...items);
        token = typeof body.next_page_token === 'string' ? body.next_page_token : undefined;
    } while (token !== undefined);

    return found;
};

/** The monetary series of `refs` and the offer DFO gives for them, from each series' currency
 *  options. */
export const readLive = async (
    client: Lookups,
    refs: Readonly<Record<string, Ref>>,
    lane: Lane,
): Promise<LiveData> => {
    const series = seriesFromRefs(refs);
    const answers = await Promise.all(
        series.map(async ({ key, dataset }) => ({
            key,
            items: await currencyOptions(client, lane, dataset),
        })),
    );

    return { series, offer: offerFromOptions(answers) };
};

/**
 * The page's reads of `refs`, refs.json's `data`, with `options` for the DAC1 reads. The graph
 * lookup and the currency options run in the same lane as the DAC1 reads, the build's unless
 * `options` gives another, so the build's requests share one bound.
 *
 * @throws An error naming the page, whose cause is the failed read or the refused answer.
 */
export const readOdaCounts = async (
    refs: Readonly<Record<ReadKey, Ref>>,
    options: BuildReadOptions = {},
): Promise<Built> => {
    const client = createBuildClient();
    const started = Date.now();
    const { lane = buildLane } = options;
    const [counts, definitions, live] = await Promise.all([
        readChecked(PAGE, countsSources(refs), deriveCounts, options),
        readDefinitions(client, lane),
        readLive(client, refs, lane),
    ]).catch((error: unknown) => {
        throw new Error(`The build read of ${PAGE} failed, so the build stops.`, {
            cause: error,
        });
    });

    console.info(
        `${PAGE}: ${READ_KEYS.length} reads, the definitions and ${live.series.length} currency lists in ${((Date.now() - started) / 1000).toFixed(1)} s`,
    );

    return { counts, definitions, live };
};

/** The page's build-time read: the counts, the definitions and the currency offer. */
export const odaBuild: BuildPage<Built> = {
    name: PAGE,
    build: (options) => readOdaCounts(refs.data, options),
};

export default odaBuild;
