/**
 * `readComponent`'s own failure paths: a ref outside the service's id form
 * reaches no URL, and each way the transport can fail is a `BackendError`
 * with a machine-readable code.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { BackendError, readComponent } from '../liveBackend.ts';
import { liveFailureKind } from '../liveCards.ts';
import { APIS, DATASET_FRAME, legacyRead } from './fixtures/component-read.ts';
import { apisReplies, problemReply } from '../../test/contractBodies.ts';
import { contractExempt } from '../../test/contractReplies.ts';

const REF = { component_id: 'cmp_00000000000000000000000001', revision: 3 };

const backendOver = (answer: () => Response | Promise<Response>) => {
    const calls: string[] = [];
    const fetcher = async (url: string | URL | Request) => {
        calls.push(String(url));

        return answer();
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

const failureOf = async (backend: ReturnType<typeof backendOver>['backend'], ref = REF) =>
    readComponent(backend, ref).then(
        () => assert.fail('the read should have failed'),
        (error: unknown) => error,
    );

const BAD_REFS = [
    { component_id: '..', revision: 1 },
    { component_id: '.', revision: 1 },
    { component_id: 'cmp_a/../b', revision: 1 },
    { component_id: 'cmp_a?x=1', revision: 1 },
    { component_id: 'cmp_', revision: 1 },
    { component_id: `cmp_${'a'.repeat(65)}`, revision: 1 },
    { component_id: 'cmp_00000000000000000000000001', revision: 0 },
    { component_id: 'cmp_00000000000000000000000001', revision: 1.5 },
];

test('a ref outside the service’s id form is request_invalid and reaches no URL', async () => {
    for (const ref of BAD_REFS) {
        const { calls, backend } = backendOver(() => Response.json({}));
        const failure = await failureOf(backend, ref);

        assert.ok(failure instanceof BackendError, JSON.stringify(ref));
        assert.equal(failure.code, 'request_invalid', JSON.stringify(ref));
        assert.equal(calls.length, 0, JSON.stringify(ref));
    }
});

test('each transport outcome is a back-end error with its own code', async () => {
    const cases: [string, () => Response, string][] = [
        [
            'dfo-apis unreachable',
            () => {
                throw new TypeError('fetch failed');
            },
            'backend_unreachable',
        ],
        [
            'the call times out',
            () => {
                throw new DOMException('timed out', 'TimeoutError');
            },
            'backend_unreachable',
        ],
        [
            'a refusal with no readable code',
            () =>
                contractExempt(
                    Response.json({ code: 'Bad credential x' }, { status: 401 }),
                    'a refusal in no shape of the contract',
                ),
            'backend_refused',
        ],
        [
            'a 200 outside the contract',
            () => contractExempt(new Response('not json'), 'a body in no shape of the contract'),
            'backend_invalid',
        ],
    ];

    for (const [name, answer, code] of cases) {
        const failure = await failureOf(backendOver(answer).backend);

        assert.ok(failure instanceof BackendError, name);
        assert.equal(failure.code, code, name);
        assert.equal(failure.retryable, code === 'backend_unreachable', name);
        assert.ok(!failure.message.includes('Bad credential'), name);
    }
});

test('a refusal with no problem body is retryable by its status', async () => {
    for (const [status, retryable] of [
        [429, true],
        [502, true],
        [404, false],
    ] as const) {
        const failure = await failureOf(
            backendOver(() =>
                contractExempt(
                    new Response('No body.', { status }),
                    'an answer from in front of the API',
                ),
            ).backend,
        );

        assert.ok(failure instanceof BackendError);
        assert.equal(failure.retryable, retryable, String(status));
    }
});

test('a refusal reaches the caller as its code, status and retry alone', async (t) => {
    t.mock.method(console, 'error', () => {});

    for (const [status, code, retryable, kind] of [
        [503, 'service_unavailable', true, 'transient'],
        [404, 'not_found', false, 'permanent'],
        [410, 'version_withdrawn', false, 'withdrawn'],
    ] as const) {
        const { backend } = backendOver(() =>
            problemReply(status, code, { detail: 'A detail of the API.' }),
        );
        const failure = await failureOf(backend);

        assert.ok(failure instanceof BackendError, code);
        assert.deepEqual(
            [failure.code, failure.status, failure.retryable],
            [code, status, retryable],
        );
        assert.equal(liveFailureKind(failure), kind, code);
        assert.ok(!JSON.stringify(failure).includes('A detail of the API.'), code);
    }
});

test('a read of a well-formed ref asks the service for that revision', async () => {
    const { calls, backend } = backendOver(() =>
        Response.json(legacyRead(REF.component_id, 3, DATASET_FRAME)),
    );

    await readComponent(backend, REF);

    assert.deepEqual(calls, [
        `${APIS}/internal/presentation/components/${REF.component_id}/legacy?revision=3`,
    ]);
});
