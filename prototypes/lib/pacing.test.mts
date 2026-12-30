import assert from 'node:assert/strict';
import test from 'node:test';

import { RateLimitError } from '@developmentfinance/client/errors';

import { createLane, createPacer, pickClient, surfaceOf } from './pacing.ts';
import { refusal, specId } from './testService.mts';

const tick = () => new Promise((resolve) => setTimeout(resolve, 1));

test('runs at most its limit of tasks at once, in the order they came, past a failure', async () => {
    const pacer = createPacer({ limit: 2 });
    let running = 0;
    let most = 0;
    const started: number[] = [];
    const task = (index: number) => async () => {
        started.push(index);
        running += 1;
        most = Math.max(most, running);
        await tick();
        running -= 1;

        if (index === 0) {
            throw new Error('first task failed');
        }

        return index;
    };

    const results = await Promise.allSettled(
        Array.from({ length: 7 }, (_, index) => pacer.run(task(index))),
    );

    assert.equal(most, 2);
    assert.deepEqual(started, [0, 1, 2, 3, 4, 5, 6]);
    assert.equal(results[0]?.status, 'rejected');
    assert.deepEqual(
        results.slice(1).map((result) => (result.status === 'fulfilled' ? result.value : null)),
        [1, 2, 3, 4, 5, 6],
    );

    // Every slot is free again.
    const after = await Promise.all([pacer.run(async () => running), pacer.run(async () => 0)]);

    assert.deepEqual(after, [0, 0]);
});

test('an aborted waiting task leaves the queue and rejects at once, and the next takes its slot', async () => {
    const lane = createLane(1);
    let release = () => {};
    const held = lane.run(
        () =>
            new Promise<void>((resolve) => {
                release = resolve;
            }),
    );
    const controller = new AbortController();
    const started: string[] = [];
    const dropped = lane.run(async () => started.push('dropped'), controller.signal);
    const next = lane.run(async () => started.push('next'));
    const reason = new Error('superseded');

    controller.abort(reason);
    // It rejects while the first task still holds the slot.
    await assert.rejects(dropped, (error) => error === reason);

    release();
    await Promise.all([held, next]);
    assert.deepEqual(started, ['next']);

    // A task whose signal is already aborted does not run, even with a slot free.
    await assert.rejects(
        lane.run(async () => started.push('late'), controller.signal),
        (error) => error === reason,
    );
    assert.deepEqual(started, ['next']);
});

const VERSIONS = 'https://developmentfinance.org/v2/datasets/spec_x/versions';
const POST = { method: 'POST' };

test('a malformed allowance header leaves the last reading in place', async () => {
    const now = 1_000_000;
    const answers = [
        new Response('{}', {
            headers: { 'x-ratelimit-remaining': '37', 'x-ratelimit-reset': '20' },
        }),
        new Response('{}', {
            headers: { 'x-ratelimit-remaining': 'many', 'x-ratelimit-reset': '20' },
        }),
        new Response('{}', {
            headers: { 'x-ratelimit-remaining': '30', 'x-ratelimit-reset': 'soon' },
        }),
    ];
    const pacer = createPacer({
        limit: 4,
        fetch: async () => answers.shift() ?? new Response('{}'),
        now: () => now,
    });

    for (let request = 0; request < 3; request += 1) {
        await pacer.fetch(VERSIONS, POST);
    }

    // The first reading, less the two requests since.
    assert.deepEqual(pacer.allowance('versions'), { remaining: 35, until: now + 20_000 });
});

test('reads the allowance off each response less the requests sent since, keeps the lowest in a window, and drops it once reset', async () => {
    let now = 1_000_000;
    const answers = [
        new Response('{}', {
            headers: { 'x-ratelimit-remaining': '37', 'x-ratelimit-reset': '20' },
        }),
        new Response('{}'),
        new Response('{}', {
            headers: { 'x-ratelimit-remaining': '30', 'x-ratelimit-reset': '19' },
        }),
        // A response to an earlier request, arriving late.
        new Response('{}', {
            headers: { 'x-ratelimit-remaining': '38', 'x-ratelimit-reset': '19' },
        }),
        new Response('{}', {
            headers: { 'x-ratelimit-remaining': '119', 'x-ratelimit-reset': '60' },
        }),
    ];
    const pacer = createPacer({
        limit: 4,
        fetch: async () => answers.shift() ?? new Response('{}'),
        now: () => now,
    });

    assert.equal(pacer.allowance('versions'), null);

    const response = await pacer.fetch(VERSIONS, POST);

    assert.equal(response.status, 200);
    assert.deepEqual(pacer.allowance('versions'), { remaining: 37, until: now + 20_000 });

    await pacer.fetch(VERSIONS, POST);
    assert.deepEqual(pacer.allowance('versions'), { remaining: 36, until: now + 20_000 });

    now += 1_000;
    await pacer.fetch(VERSIONS, POST);
    assert.deepEqual(pacer.allowance('versions'), { remaining: 30, until: now + 19_000 });

    await pacer.fetch(VERSIONS, POST);
    assert.deepEqual(pacer.allowance('versions'), { remaining: 29, until: now + 19_000 });

    now += 19_000;
    assert.equal(pacer.allowance('versions'), null);

    // The next window's first response starts a new reading.
    await pacer.fetch(VERSIONS, POST);
    assert.deepEqual(pacer.allowance('versions'), { remaining: 119, until: now + 60_000 });
});

test('a definition counts against write, a version request or a list of options against versions, and any other GET against neither', () => {
    const origin = 'https://developmentfinance.org';

    for (const [method, path, surface] of [
        ['POST', '/v2/datasets', 'write'],
        ['POST', '/v2/datasets/spec_x/versions', 'versions'],
        ['GET', '/v2/datasets/spec_x/options?axis=currency', 'versions'],
        ['GET', '/v2/datasets/spec_x', null],
        ['GET', '/v2/datasets/spec_x/versions/cv_x/data?format=parquet', null],
        ['GET', '/v2/graph/node?id=Gross', null],
    ] as const) {
        assert.equal(surfaceOf(`${origin}${path}`, { method }), surface, path);
        assert.equal(surfaceOf(new Request(`${origin}${path}`, { method })), surface, path);
    }
});

/** A pacer on a service that allows two version requests every 60 seconds, whose waits end at
 *  once and move the clock on. */
const spent = () => {
    let now = 1_000_000;
    const sent: { at: number; url: string }[] = [];
    const waits: number[] = [];
    let left = 2;
    const pacer = createPacer({
        limit: 4,
        fetch: async (input) => {
            sent.push({ at: now, url: String(input) });
            left -= 1;

            return new Response('{}', {
                headers: { 'x-ratelimit-remaining': String(left), 'x-ratelimit-reset': '60' },
            });
        },
        now: () => now,
        sleep: async (ms, signal) => {
            signal?.throwIfAborted();
            waits.push(ms);
            now += ms;
            left = 2;
        },
    });

    return { pacer, sent, waits };
};

test('a request on a spent surface waits for its next window, and one on another surface does not', async () => {
    const { pacer, sent, waits } = spent();

    await pacer.fetch(VERSIONS, POST);
    await pacer.fetch(VERSIONS, POST);
    assert.equal(pacer.allowance('versions')?.remaining, 0);

    await pacer.fetch(VERSIONS);
    assert.deepEqual(waits, []);

    await pacer.fetch(VERSIONS, POST);
    assert.deepEqual(waits, [60_000]);
    assert.equal(sent.length, 4);
});

test('requests sent together take no more than the allowance left between them', async () => {
    const { pacer, waits } = spent();

    await pacer.fetch(VERSIONS, POST);
    // One is left, so the first goes and the second waits, before either is answered.
    await Promise.all([pacer.fetch(VERSIONS, POST), pacer.fetch(VERSIONS, POST)]);

    assert.deepEqual(waits, [60_000]);
});

test('an aborted request leaves the wait and is not sent', async () => {
    const { pacer, sent } = spent();
    const reason = new Error('superseded');

    await pacer.fetch(VERSIONS, POST);
    await pacer.fetch(VERSIONS, POST);
    await assert.rejects(
        pacer.fetch(VERSIONS, { ...POST, signal: AbortSignal.abort(reason) }),
        (error) => error === reason,
    );
    assert.equal(sent.length, 2);
});

test('a refused request of a pick fails at once as a rate limit, and is sent once', async () => {
    const real = globalThis.fetch;
    let sent = 0;

    globalThis.fetch = async () => {
        sent += 1;

        return refusal('rate_limited', 429, 1);
    };

    try {
        await assert.rejects(
            pickClient().request('POST', `/datasets/${specId('a')}/versions`, {
                json: {},
                timeout: 5000,
            }),
            RateLimitError,
        );
    } finally {
        globalThis.fetch = real;
    }

    assert.equal(sent, 1);
});
