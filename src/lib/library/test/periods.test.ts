import assert from 'node:assert/strict';
import test from 'node:test';

import { DATASET_FRAME, legacyRead } from '../../studio/test/fixtures/component-read.ts';
import { apisReplies, problemReply } from '../../test/contractBodies.ts';
import { contractExempt } from '../../test/contractReplies.ts';
import { allPeriodsFixed } from '../periods.ts';

const APIS = 'https://apis.test';
const A = { component_id: 'cmp_0000000000000000000000000A', revision: 2 };
const B = { component_id: 'cmp_0000000000000000000000000B', revision: 5 };

// dfo-apis' component reads, answering each id from `answers`.
const backendOver = (answers: Record<string, () => Response>) => {
    const calls: string[] = [];
    const fetcher = async (url: string | URL | Request) => {
        calls.push(String(url));

        const id = /components\/([^/]+)/.exec(String(url))?.[1] ?? '';

        return answers[id]();
    };

    return {
        calls,
        backend: {
            apisBase: APIS,
            fetch: async () => assert.fail('a public route was read'),
            firstPartyFetch: apisReplies(fetcher),
        },
    };
};

// The drawing of `ref` with `value` as its window's mode.
const mode =
    (value: unknown, ref = A) =>
    () => {
        const reply = Response.json({
            ...legacyRead(ref.component_id, ref.revision, DATASET_FRAME),
            period_mode: value,
        });

        return value === 'fixed' || value === 'rolling'
            ? reply
            : contractExempt(reply, 'a mode the contract does not name');
    };

test('every card fixed is fixed, and each card is read at its revision', async () => {
    const { calls, backend } = backendOver({
        cmp_0000000000000000000000000A: mode('fixed'),
        cmp_0000000000000000000000000B: mode('fixed', B),
    });

    assert.equal(await allPeriodsFixed(backend, [A, B]), 'fixed');
    assert.deepEqual(calls.sort(), [
        `${APIS}/internal/presentation/components/cmp_0000000000000000000000000A/legacy?revision=2`,
        `${APIS}/internal/presentation/components/cmp_0000000000000000000000000B/legacy?revision=5`,
    ]);
});

test('a rolling card is rolling, and a card whose mode is not known names why', async () => {
    const cases: [string, Record<string, () => Response>, (typeof A | null)[]][] = [
        [
            'rolling',
            {
                cmp_0000000000000000000000000A: mode('fixed'),
                cmp_0000000000000000000000000B: mode('rolling', B),
            },
            [A, B],
        ],
        [
            'mode_missing',
            {
                cmp_0000000000000000000000000A: mode('fixed'),
                cmp_0000000000000000000000000B: mode(undefined, B),
            },
            [A, B],
        ],
        ['mode_unknown', { cmp_0000000000000000000000000A: mode('frozen') }, [A]],
        ['no_revision', { cmp_0000000000000000000000000A: mode('fixed') }, [A, null]],
        ['no_cards', {}, []],
    ];

    for (const [found, answers, refs] of cases) {
        assert.equal(await allPeriodsFixed(backendOver(answers).backend, refs), found);
    }
});

test('a refused read rejects with its code', async () => {
    const { backend } = backendOver({
        cmp_0000000000000000000000000A: () => problemReply(404, 'not_found'),
    });

    await assert.rejects(allPeriodsFixed(backend, [A]), { code: 'not_found' });
});
