import assert from 'node:assert/strict';
import { test } from 'node:test';

import { upstreamUsage } from '../usage.ts';

type Sent = { url: string; body: unknown };

const usageOver = (answer: () => Response | Promise<Response>) => {
    const sent: Sent[] = [];
    const failures: unknown[] = [];
    const usage = upstreamUsage({
        base: 'https://apis.test',
        fetchImpl: async (input, init) => {
            sent.push({ url: String(input), body: JSON.parse(String(init?.body)) });

            return answer();
        },
        log: (_message, error) => failures.push(error),
    });

    return { usage, sent, failures };
};

test('the counts of accounts and keys are the ones dfo-apis answers', async () => {
    const { usage, sent } = usageOver(() =>
        Response.json({ accounts: { ann: 12 }, keys: { k1: 3, k2: 0 } }),
    );
    const counts = await usage.read({ accounts: ['ann'], keys: ['k1', 'k2'] });

    assert.equal(counts?.accounts.get('ann'), 12);
    assert.deepEqual(
        [...(counts?.keys ?? [])],
        [
            ['k1', 3],
            ['k2', 0],
        ],
    );
    assert.deepEqual(sent, [
        {
            url: 'https://apis.test/internal/accounts/key-usage',
            body: { accounts: ['ann'], keys: ['k1', 'k2'] },
        },
    ]);

    await usage.read({});
    assert.equal(sent.length, 1);
});

test('counts that cannot be read are null, never 0', async () => {
    for (const answer of [
        () => new Response(null, { status: 503 }),
        () => Response.json({ accounts: {}, keys: {} }),
        () => Response.json({ accounts: { ann: '12' } }),
        () => Promise.reject(new Error('unreachable')),
    ]) {
        const { usage, failures } = usageOver(answer);

        assert.equal(await usage.read({ accounts: ['ann'] }), null);
        assert.equal(failures.length, 1);
    }
});

test('a reset that dfo-apis refuses throws', async () => {
    const done = usageOver(() => new Response(null, { status: 204 }));

    await done.usage.reset({ accounts: ['ann'], keys: ['k1'] });
    assert.deepEqual(done.sent, [
        {
            url: 'https://apis.test/internal/accounts/reset-key-usage',
            body: { accounts: ['ann'], keys: ['k1'] },
        },
    ]);

    const refused = usageOver(() => new Response(null, { status: 403 }));

    await assert.rejects(refused.usage.reset({ accounts: ['ann'] }));
});
