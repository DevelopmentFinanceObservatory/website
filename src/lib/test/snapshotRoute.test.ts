import './serverModules.ts';

import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';

import { snapshotShare } from '../studio/shareDialog.ts';

const APIS_SHARES = new URL('../chat/apisShares.ts', import.meta.url).href;
const COMPONENT_ID = 'comp_00000000000000000000000001';
const LEGACY_ID = 'Live0006';

const stubs = new Map([
    ['@/lib/auth/session', 'export const getUser = async () => ({ id: "owner" });'],
    ['@/lib/search/searchShare', 'export const getSearchShare = async () => null;'],
    [
        '@/lib/chat/shareStore',
        `import { SharesError } from ${JSON.stringify(APIS_SHARES)};
        export const writeOwnShare = async (headers) => {
            if (headers.get('x-test-result') === 'not_found') return 'not_found';
            if (headers.get('x-test-result') === 'transient') {
                throw new SharesError('transient_unavailable', { status: 503, retryable: true });
            }
            throw new SharesError('request_invalid', { status: 400 });
        };`,
    ],
]);

registerHooks({
    resolve(specifier, context, nextResolve) {
        const stub = stubs.get(specifier);

        if (stub) {
            return { url: `data:text/javascript,${encodeURIComponent(stub)}`, shortCircuit: true };
        }

        return nextResolve(specifier === 'next/server' ? 'next/server.js' : specifier, context);
    },
});

const { PATCH, DELETE } = await import('../../app/api/share/[id]/route.ts');

test('strict snapshot refusal stays nonretryable from the owner route to the dialog', async (t) => {
    t.mock.method(console, 'error', () => {});
    const cases = [
        [PATCH, COMPONENT_ID, 'strict', 400, 'snapshot_unavailable', false, 'blocked'],
        [PATCH, COMPONENT_ID, 'transient', 502, 'transient_unavailable', true, 'failed'],
        [PATCH, COMPONENT_ID, 'not_found', 404, 'not_found', false, 'failed'],
        [PATCH, LEGACY_ID, 'strict', 502, 'transient_unavailable', true, 'failed'],
        [DELETE, COMPONENT_ID, 'strict', 502, 'transient_unavailable', true, 'failed'],
    ] as const;

    for (const [route, id, result, status, code, retryable, outcome] of cases) {
        const responses: Response[] = [];
        const fetcher: typeof fetch = async (input, init) => {
            const headers = new Headers(init?.headers);
            headers.set('x-test-result', result);
            const response = await route(
                new Request(new URL(String(input), 'https://site.test'), {
                    ...init,
                    headers,
                    method: route === DELETE ? 'DELETE' : init?.method,
                }),
                { params: Promise.resolve({ id }) },
            );
            responses.push(response.clone());

            return response;
        };

        // A failure whose answer says a retry will not help is `refused`.
        assert.equal(
            await snapshotShare(fetcher, id),
            outcome === 'failed' && !retryable ? 'refused' : outcome,
        );
        assert.equal(responses.length, 1);
        assert.equal(responses[0].status, status);
        const problem = await responses[0].json();

        assert.equal(problem.code, code);
        assert.equal(problem.retryable, retryable);
    }
});
