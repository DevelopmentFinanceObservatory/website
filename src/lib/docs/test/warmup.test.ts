/**
 * The bounded wait register() (src/instrumentation.ts) puts on the docs
 * corpus load at startup (source/warmup.ts).
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { awaitDocsWarmup, type DocsWarmupOutcome } from '../source/warmup.ts';

const WAIT_MS = 200;

const cases: { name: string; load: () => Promise<unknown>; outcome: DocsWarmupOutcome }[] = [
    { name: 'a load that resolves', load: () => Promise.resolve({}), outcome: 'loaded' },
    {
        name: 'a load that rejects',
        load: () => Promise.reject(new Error('bucket unreachable')),
        outcome: 'failed',
    },
    // A stalled bucket read: the load never settles.
    { name: 'a load that never settles', load: () => new Promise(() => {}), outcome: 'timed out' },
];

for (const { name, load, outcome } of cases) {
    test(`the startup wait ends within its budget for ${name}`, async (t) => {
        t.mock.method(console, 'warn', () => {});

        const started = performance.now();
        const result = await Promise.race([
            awaitDocsWarmup(load, WAIT_MS),
            new Promise<'unbounded'>((resolve) =>
                setTimeout(() => resolve('unbounded'), WAIT_MS * 5),
            ),
        ]);
        const elapsed = performance.now() - started;

        assert.equal(result, outcome);
        assert.ok(elapsed < WAIT_MS + 100, `waited ${Math.round(elapsed)} ms`);

        if (outcome === 'timed out') {
            assert.ok(elapsed >= WAIT_MS - 5, `waited ${Math.round(elapsed)} ms`);
        }
    });
}
