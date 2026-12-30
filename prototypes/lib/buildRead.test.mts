import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import test, { mock } from 'node:test';

import { StoredVersions } from '@developmentfinance/client';
import { NotFoundError, ServerError } from '@developmentfinance/client/errors';
import type { Row } from '@developmentfinance/client/types';

import {
    BUILD_TIMEOUT_MS,
    BUILD_USER_AGENT,
    checkOneVersionPerSpec,
    createBuildClient,
    readChecked,
    READ_ATTEMPTS,
    readNewest,
    stamped,
} from './buildRead.ts';
import { type Derive, versionOf } from './liveRead.ts';
import { createLane, liveClient } from './pacing.ts';
import { type Asked, createService, refusal, specId, versionId } from './testService.mts';

const [BASE, DERIVED] = [specId('a'), specId('b')];
const [FIRST, SECOND, CALCULATED] = [versionId('c'), versionId('d'), versionId('e')];

const sources = {
    aid: { dataset: BASE },
    total: { dataset: DERIVED, inputs: { aid: BASE } },
};

const valueOf = (rows: Record<string, Row[]>) =>
    Object.values(rows).map((read) => read.at(-1)?.value);

/** The build's client on a stand-in service that holds the base dataset at FIRST and one derived
 *  from it, whose version read the base dataset at `input`. */
const served = ({
    input = FIRST,
    ...options
}: { input?: string } & Pick<Parameters<typeof createService>[0], 'answer' | 'warnings'> = {}) => {
    const { asked, fetch, latest } = createService({
        latest: { [BASE]: FIRST, [DERIVED]: CALCULATED },
        inputs: { [DERIVED]: { aid: { specId: BASE, contentVersion: input } } },
        ...options,
    });

    return { asked, latest, client: createBuildClient({ fetch }), lane: createLane(1) };
};

/** Runs `body` with console.info stubbed. */
const quietly = async (body: () => Promise<void>) => {
    const info = mock.method(console, 'info', () => {});

    try {
        await body();
    } finally {
        info.mock.restore();
    }
};

const versionRequests = (asked: readonly Asked[]) =>
    asked.filter(({ route }) => route.startsWith('POST ')).length;

test('reads the latest versions, stamps the read and records the base version behind each source', async () => {
    const { asked, client, lane } = served();
    const read = await readNewest('p', sources, valueOf, { client, lane, now: () => 0 });

    assert.deepEqual(read, {
        value: [200, 200],
        retrieved: '1970-01-01T00:00:00.000Z',
        sources: {
            aid: [{ specId: BASE, contentVersion: FIRST }],
            total: [{ specId: BASE, contentVersion: FIRST }],
        },
    });
    assert.equal(versionRequests(asked), 2);
});

test('a refused version request is sent again after the wait DFO names', async () => {
    let refusals = 2;
    const { asked, client, lane } = served({
        answer: ({ route }) =>
            route.startsWith('POST ') && refusals-- > 0
                ? refusal('rate_limited', 429, 0)
                : undefined,
    });

    const read = await readNewest('p', { aid: sources.aid }, valueOf, { client, lane });

    assert.deepEqual(read.value, [200]);
    assert.equal(versionRequests(asked), 3);
});

for (const [label, answer, derive] of [
    ['a read fails', () => refusal('dataset_unknown', 404, 0), valueOf],
    [
        'the derivation refuses the rows',
        () => undefined,
        () => {
            throw new Error('62 contexts expected');
        },
    ],
] as const) {
    test(`throws, naming the page, when ${label}`, async () => {
        const { client, lane } = served({ answer });

        await assert.rejects(
            readNewest('fragility-finance', sources, derive, { client, lane }),
            (error: Error) =>
                /fragility-finance/.test(error.message) && error.cause instanceof Error,
        );
    });
}

test('each read may take the build time limit', async () => {
    let given = 0;

    await stamped('p', async (timeout) => {
        given = timeout;

        return { value: 1, sources: {} };
    });

    assert.equal(given, BUILD_TIMEOUT_MS);
});

test('reads every source once more when DFO stored a version between two reads', async () => {
    await quietly(async () => {
        // The derived version read the base dataset at SECOND, stored after the first read.
        const { asked, client, lane, latest } = served({
            input: SECOND,
            answer: ({ route }) => {
                if (route === `POST /v2/datasets/${DERIVED}/versions`) {
                    latest[BASE] = SECOND;
                }

                return undefined;
            },
        });

        // A derivation that refuses rows of two releases sees only the second read's.
        const derive: Derive<'aid' | 'total', string> = (_rows, reads) => {
            const { contentVersion } = versionOf(reads.aid.data);

            assert.equal(contentVersion, reads.total.facts?.inputs.aid);

            return contentVersion;
        };
        const read = await readNewest('p', sources, derive, { client, lane });

        assert.equal(read.value, SECOND);
        assert.equal(read.sources.aid[0]?.contentVersion, SECOND);
        assert.equal(versionRequests(asked), 4);
    });
});

test('logs an expected warning of rows left out, and any of low coverage, with what DFO states', async () => {
    const info = mock.method(console, 'info', () => {});
    const { client, lane } = served({
        warnings: {
            [DERIVED]: [
                {
                    code: 'combinations_missing',
                    severity: 'warn',
                    detail: 'Few combinations.',
                    params: { step: 'total', input: 'aid', present: 40, expected: 100 },
                },
                {
                    code: 'coverage_below_scope',
                    severity: 'warn',
                    detail: 'Figures left out.',
                    params: { reasons: ['figures_known_wrong'], count: 1 },
                },
            ],
        },
    });

    try {
        await readNewest(
            'p',
            { ...sources, total: { ...sources.total, expects: ['combinations_missing'] } },
            valueOf,
            { client, lane },
        );
        assert.equal(info.mock.callCount(), 2);
        assert.match(
            String(info.mock.calls[0]?.arguments),
            /total.*combinations_missing.*"present":40,"expected":100/,
        );
        assert.match(
            String(info.mock.calls[1]?.arguments),
            /total.*coverage_below_scope.*figures_known_wrong/,
        );
    } finally {
        info.mock.restore();
    }
});

test('fails the build when the read again still rests on one dataset at two versions', async () => {
    await quietly(async () => {
        const { asked, client, lane } = served({ input: SECOND });

        await assert.rejects(readNewest('p', sources, valueOf, { client, lane }));
        assert.equal(versionRequests(asked), 4);
    });
});

/** A build read of one dataset whose first `failures.length` fetches fail with them, on a clock
 *  that only the waits and `took`, the time a fetch takes, move. */
const failingRead = async (
    failures: readonly Error[],
    { timeout = BUILD_TIMEOUT_MS, took = 0 },
) => {
    const { client, lane } = served();
    const [waits, timeouts]: number[][] = [[], []];
    let clock = 0;
    const read = readNewest('p', { aid: sources.aid }, valueOf, {
        client: {
            request: client.request.bind(client),
            fetch: async (dataset, options) => {
                const failure = failures[timeouts.length];

                timeouts.push(options.timeout ?? 0);
                clock += took;

                if (failure !== undefined) {
                    throw failure;
                }

                return client.fetch(dataset, options);
            },
        },
        lane,
        timeout,
        now: () => clock,
        sleep: async (ms) => {
            waits.push(ms);
            clock += ms;
        },
    });
    const [result] = await Promise.allSettled([read]);

    return {
        waits,
        timeouts,
        outcome: result.status === 'fulfilled' ? result.value.value : result.reason.cause,
    };
};

test('takes a read that can succeed later again, with growing waits inside its timeout', async () => {
    const busy = (retryAfterMs: number | null = 1000) =>
        new ServerError({
            code: 'network_error',
            status: 503,
            retryable: true,
            retryAfterMs,
        });
    const missing = new NotFoundError({ code: null, status: 404 });

    await quietly(async () => {
        assert.deepEqual(await failingRead([busy(), busy(45_000)], { took: 1000 }), {
            waits: [10_000, 45_000],
            timeouts: [600_000, 589_000, 543_000],
            outcome: [200],
        });

        const down = Array.from({ length: READ_ATTEMPTS }, () => busy());
        const given = await failingRead(down, {});

        assert.deepEqual(given.waits, [10_000, 20_000, 40_000]);
        assert.equal(given.outcome, down.at(-1));

        // The second wait would pass the read's own timeout.
        const short = await failingRead(down, { timeout: 25_000 });

        assert.deepEqual(short.waits, [10_000]);
        assert.equal(short.outcome, down[1]);

        const refused = await failingRead([missing], {});

        assert.deepEqual(refused.waits, []);
        assert.equal(refused.outcome, missing);
    });
});

test('records the versions read as a check of them, each base dataset once', async () => {
    const { client, lane } = served();
    const { stored } = await readChecked('p', sources, valueOf, { client, lane });

    assert.deepEqual(stored, {
        format_version: 2,
        heads: [{ spec_id: BASE, content_version: FIRST }],
    });
    // The client reads it back, as the page does.
    assert.deepEqual(StoredVersions.fromJSON(stored).toJSON(), stored);
});

test('checkOneVersionPerSpec refuses reads that took one dataset at two versions, naming both', () => {
    const source = (dataset: string, contentVersion: string) => [
        { specId: dataset, contentVersion },
    ];

    checkOneVersionPerSpec('page', { a: source('s1', 'cv1') }, { b: source('s1', 'cv1') });
    assert.throws(
        () =>
            checkOneVersionPerSpec(
                'page',
                { a: source('s1', 'cv2'), b: source('s2', 'cv1') },
                { c: source('s1', 'cv1') },
            ),
        /page took one dataset at two versions.*s1 at cv1 and cv2\./,
    );
});

test('every client the build creates sends the build User-Agent', async () => {
    let sent: string | null = null;
    const fetch: typeof globalThis.fetch = async (input, init) => {
        sent = new Request(input, init).headers.get('user-agent');

        return Response.json({});
    };

    await createBuildClient({ fetch })
        .request('GET', '/anything', { timeout: 1000 })
        .catch(() => undefined);

    assert.equal(BUILD_USER_AGENT, 'dfo-prototypes-build/1');
    assert.equal(sent, BUILD_USER_AGENT);

    // A page's build reads create their client only through createBuildClient.
    const app = path.join(import.meta.dirname, '..', 'app');
    const builds = readdirSync(app, { withFileTypes: true })
        .map((entry) => path.join(app, entry.name, '_lib', 'build.ts'))
        .filter((file) => existsSync(file));

    assert.ok(builds.length > 0);

    for (const file of builds) {
        assert.doesNotMatch(readFileSync(file, 'utf8'), /new Client\(/, file);
    }

    assert.equal(
        readFileSync(path.join(import.meta.dirname, 'buildRead.ts'), 'utf8').match(/new Client\(/g)
            ?.length,
        1,
    );
});

test('the browser live client does not send the build User-Agent', async () => {
    const real = globalThis.fetch;
    let sent: string | null = null;
    let requested = false;

    globalThis.fetch = async (input, init) => {
        requested = true;
        sent = new Request(input, init).headers.get('user-agent');

        return Response.json({});
    };

    try {
        await liveClient()
            .request('GET', '/anything', { timeout: 1000 })
            .catch(() => undefined);
    } finally {
        globalThis.fetch = real;
    }

    assert.ok(requested, 'the live client sent a request');
    assert.notEqual(sent, BUILD_USER_AGENT);
});
