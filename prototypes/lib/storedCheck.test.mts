import assert from 'node:assert/strict';
import test, { mock } from 'node:test';

import { Client } from '@developmentfinance/client';

import { createLane } from './pacing.ts';
import { refreshIfNewer, retrievedParts, settledState } from './storedCheck.ts';
import { type Asked, createService, refusal, specId, versionId } from './testService.mts';

const [SPEC, OTHER, DERIVED] = [specId('a'), specId('b'), specId('c')];
const [VERSION, NEWER, CALCULATED] = [versionId('d'), versionId('e'), versionId('f')];

/** The versions the build read: SPEC and OTHER at VERSION. */
const BUILT = {
    format_version: 2 as const,
    heads: [
        { spec_id: SPEC, content_version: VERSION },
        { spec_id: OTHER, content_version: VERSION },
    ],
};

/** A client on a stand-in service that holds SPEC at `version` and OTHER at VERSION, with a
 *  dataset derived from SPEC whose version read SPEC at `input`. */
const serviceAt = (
    version: string,
    {
        input = version,
        answer,
    }: { input?: string; answer?: (asked: Asked) => Response | undefined } = {},
) => {
    const { asked, fetch } = createService({
        latest: { [SPEC]: version, [OTHER]: VERSION, [DERIVED]: CALCULATED },
        inputs: { [DERIVED]: { aid: { specId: SPEC, contentVersion: input } } },
        ...(answer && { answer }),
    });
    const client = new Client({ apiKey: false, dataApi: 'v2', fetch, maxRetries: 0 });

    return { asked, client };
};

const isRead = ({ route }: Asked) => route.startsWith('POST ');

const sources = {
    a: { dataset: SPEC },
    b: { dataset: OTHER },
    c: { dataset: DERIVED, inputs: { aid: SPEC } },
};
/** The 2024 values of the reads, 200 each, added up. */
const sum = (rows: Record<'a' | 'b' | 'c', { value?: unknown }[]>) =>
    Number(rows.a[1]?.value) + Number(rows.b[1]?.value) + Number(rows.c[1]?.value);

/** A load that counts its calls. */
const counted = (derive = sum) => {
    const calls = { count: 0 };

    return {
        calls,
        load: async () => {
            calls.count += 1;

            return { sources, derive };
        },
    };
};

/** Runs `body` with console.debug stubbed, and returns how many times it was called. */
const quietly = async (body: () => Promise<void>): Promise<number> => {
    const debug = mock.method(console, 'debug', () => {});

    try {
        await body();

        return debug.mock.callCount();
    } finally {
        debug.mock.restore();
    }
};

test('asks for each dataset once and reads nothing when DFO stores the versions the build read', async () => {
    const { asked, client } = serviceAt(VERSION);
    const { calls, load } = counted();

    const result = await refreshIfNewer({ stored: BUILT, load, client, lane: createLane(4) });

    assert.deepEqual(result, { status: 'unchanged' });
    assert.deepEqual(asked.map(({ route }) => route).toSorted(), [
        `GET /v2/datasets/${SPEC}`,
        `GET /v2/datasets/${OTHER}`,
    ]);
    assert.equal(calls.count, 0);
});

test('reads every source again and derives the figures when a dataset has a newer version', async () => {
    const { asked, client } = serviceAt(NEWER);
    const { calls, load } = counted();

    const result = await refreshIfNewer({
        stored: BUILT,
        load,
        client,
        lane: createLane(4),
        now: () => Date.UTC(2026, 10, 24, 9, 41, 30),
    });

    assert.deepEqual(result, {
        status: 'refreshed',
        value: 600,
        retrieved: '2026-11-24T09:41:30.000Z',
    });
    assert.equal(asked.filter(isRead).length, 3);
    assert.equal(calls.count, 1);
});

for (const [label, make, derive] of [
    [
        'the reads again rest on one dataset at two versions',
        () => serviceAt(NEWER, { input: VERSION }),
    ],
    ['the check fails', () => serviceAt(NEWER, { answer: () => refusal('internal', 500, 1) })],
    [
        'a read again fails',
        () =>
            serviceAt(NEWER, {
                answer: (asked) => (isRead(asked) ? refusal('rate_limited', 429, 1) : undefined),
            }),
    ],
    [
        'the rows read again break a figure check',
        () => serviceAt(NEWER),
        () => {
            throw new Error('contexts_without_aid');
        },
    ],
] as [string, () => ReturnType<typeof serviceAt>, (() => never)?][]) {
    test(`fails, keeping the built figures, when ${label}`, async () => {
        let result: unknown;
        const { calls, load } = counted(derive);
        const { client, asked } = make();
        const logged = await quietly(async () => {
            result = await refreshIfNewer({
                stored: BUILT,
                load,
                client,
                lane: createLane(4),
            });
        });

        assert.deepEqual(result, { status: 'failed' });
        assert.equal(logged, 1);
        // Only a failed check stops before the page's sources load.
        assert.equal(calls.count, asked.some(isRead) ? 1 : 0);
    });
}

test('fails, asking nothing, when the page aborts the check', async () => {
    const { asked, client } = serviceAt(NEWER);
    let result: unknown;

    await quietly(async () => {
        result = await refreshIfNewer({
            stored: BUILT,
            load: counted().load,
            client,
            lane: createLane(4),
            signal: AbortSignal.abort(),
        });
    });

    assert.deepEqual(result, { status: 'failed' });
    assert.equal(asked.length, 0);
});

test('a refreshed page shows the read again and its time; any other outcome the build and its', () => {
    const built = { value: 1, retrieved: '2026-11-23T06:12:00.000Z' };
    const refreshed = settledState(built, {
        status: 'refreshed',
        value: 2,
        retrieved: '2026-11-24T09:41:30.000Z',
    });

    assert.deepEqual(refreshed, {
        value: 2,
        retrieved: '2026-11-24T09:41:30.000Z',
        check: 'refreshed',
    });
    assert.deepEqual(retrievedParts(refreshed.retrieved), { day: '2026-11-24', time: '09:41' });

    for (const status of ['unchanged', 'failed'] as const) {
        assert.deepEqual(settledState(built, { status }), { ...built, check: status });
    }
});
