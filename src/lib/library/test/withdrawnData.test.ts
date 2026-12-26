import '../../test/serverModules.ts';
import '../../test/nextCacheStub.ts';

import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';

import { CACHE, COMPONENT_BASE, componentJson, problemReply } from '../../test/contractBodies.ts';
import type { LibraryArtifact } from '../artifact.ts';

const stubs = new Map([
    ['next/headers', 'export const headers = async () => new Headers();'],
    ['next/server', 'export const after = () => {};'],
    ['@/lib/db', 'export const db = {}, libraryLookupDb = {};'],
    // React keeps a call's answer for one request, which each case here is.
    [
        'react',
        `export const cache = (read) => {
            const kept = [];
            return (...args) => {
                const held = kept.find((one) => one.args.length === args.length && one.args.every((arg, at) => Object.is(arg, args[at])));
                if (held) return held.answer;
                const answer = read(...args);
                kept.push({ args, answer });
                return answer;
            };
        };`,
    ],
]);

registerHooks({
    resolve(specifier, context, nextResolve) {
        const stub = stubs.get(specifier);

        return stub && !context.parentURL?.includes('/node_modules/')
            ? { url: `data:text/javascript,${encodeURIComponent(stub)}`, shortCircuit: true }
            : nextResolve(specifier, context);
    },
});

process.env.SEARCH_API_BASE = 'http://apis.test';
process.env.CALLER_HMAC_KEY = 'test-hmac-key';
process.env.LIVE_REFRESH_PRINCIPAL = 'test-principal';
process.env.V2_COMPONENTS_ENABLED = 'true';

const { artifactData, artifactMetadata } = await import('../withdrawnData.ts');

const SHARE = 'Ab3dEf7h';
const PAGE = 'comp_00000000000000000000000001';
const ITEMS = ['comp_00000000000000000000000002', 'comp_00000000000000000000000003'];
const sharePath = `/api/presentation/shares/${SHARE}`;
const WITHHELD = 'Hidden01';
const withheldPath = `/internal/presentation/shares/${WITHHELD}`;
const metadataPath = `/internal/presentation/shares/${SHARE}`;
const drawingPath = `/internal/presentation/components/${PAGE}/drawing`;
const card = { component_id: 'cmp_test', revision: 1, frame: null };

// A share, and a component page, of two cards dfo-apis withdrew.
const answers = new Map<string, () => Response>([
    [
        metadataPath,
        () =>
            Response.json(
                {
                    id: SHARE,
                    kind: 'canvas',
                    mode: 'live',
                    revision: 1,
                    title: null,
                    slots: [1, 2].map((slot) => ({ slot, card, served_since: null })),
                    payload: {
                        widgets: [1, 2].map((n) => ({
                            id: `c${n}`,
                            kind: 'chart',
                            turn: 1,
                            slot: n - 1,
                        })),
                    },
                    created_at: '2026-12-01T00:00:00Z',
                },
                { headers: { 'cache-control': CACHE.noStore } },
            ),
    ],
    ...[1, 2].map((slot): [string, () => Response] => [
        `${sharePath}/slots/${slot}`,
        () =>
            Response.json(
                { code: 'frame_unavailable', cause: { code: 'revoked' }, retryable: false },
                { status: 404 },
            ),
    ]),
    [
        drawingPath,
        () =>
            componentJson(
                {
                    ...COMPONENT_BASE,
                    id: PAGE,
                    kind: 'page',
                    items: ITEMS,
                    live: true,
                    problems: ITEMS.map((_, at) => ({
                        pointer: `/items/${at}`,
                        code: 'version_withdrawn',
                        action: 'stop',
                    })),
                },
                { headers: { 'cache-control': CACHE.noStore } },
            ),
    ],
    [withheldPath, () => problemReply(410, 'version_withdrawn')],
]);

for (const [shareId, requests] of [
    [SHARE, [metadataPath, `${sharePath}/slots/1`, `${sharePath}/slots/2`]],
    [PAGE, [drawingPath]],
    [WITHHELD, [withheldPath]],
] as const) {
    test(`the page and the metadata of ${shareId}, all withdrawn, give none of its text on one request for each read`, async (t) => {
        const asked: string[] = [];

        t.mock.method(globalThis, 'fetch', async (input: string | URL) => {
            const { pathname } = new URL(input);

            asked.push(pathname);

            return answers.get(pathname)!();
        });

        const artifact: LibraryArtifact = {
            id: 'a1',
            slug: 'aid',
            shareId,
            kind: 'canvas',
            mode: 'live',
            title: 'Aid reached 1111.1 million',
            description: 'It was 2222.2 million before',
            contentTitle: null,
            content: null,
            sources: [],
            steps: [],
            topics: [],
            cardDates: [],
            cardCites: [],
            publishedAt: '2026-12-01T00:00:00Z',
            updatedAt: '2026-12-01T00:00:00Z',
            revision: 1,
        };
        const [metadata, page] = await Promise.all([
            artifactMetadata(artifact, true, 0),
            artifactData(artifact, true, 0),
        ]);

        assert.deepEqual(metadata, { robots: { index: false, follow: false } });
        assert.equal(page.withdrawn, true);
        assert.deepEqual(asked.toSorted(), requests.toSorted());
    });
}
