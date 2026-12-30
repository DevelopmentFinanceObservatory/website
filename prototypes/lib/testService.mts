// A stand-in for DFO's v2 API and the storage behind it, for the tests of what the pages send and
// read. It answers a client's `fetch` with bodies and headers in the shape contract/v2 gives, and
// records each request. A test names the version each dataset is at, and may change it between
// requests.
import { createHash } from 'node:crypto';

import type { StoredVersion } from './liveRead.ts';

/** The rows of every version it serves: aid from Germany to Kenya of 100 US dollars in 2023 and
 *  200 in 2024, in the columns of a DFO version, as a Parquet file. */
// prettier-ignore
const PARQUET = Buffer.from([
    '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',
].join(''), 'base64');

const ORIGIN = 'https://developmentfinance.org';
const STORAGE = 'https://storage.googleapis.com/dfo/rows.parquet';
const BUILT_AT = '2026-12-12T11:30:00Z';
const DATASET = /^\/v2\/datasets\/([^/]+)$/;
const VERSIONS = /^\/v2\/datasets\/([^/]+)\/versions$/;
const VERSION = /^\/v2\/datasets\/([^/]+)\/versions\/([^/]+)$/;

/** One request the service got: `POST /v2/datasets/{id}/versions`, or a URL off the API. */
export type Asked = { route: string; headers: Headers; body: unknown };

/** `spec_` or `cv_` and `letter` repeated, an id as DFO writes one. */
export const specId = (letter: string): `spec_${string}` => `spec_${letter.repeat(32)}`;
export const versionId = (letter: string): string => `cv_${letter.repeat(32)}`;

/** A refusal as DFO sends one: `application/problem+json`, with the seconds to wait. */
export const refusal = (code: string, status: number, wait: number): Response =>
    Response.json(
        {
            type: `https://docs.developmentfinance.org/codes/${code}`,
            title: code.replaceAll('_', ' '),
            status,
            code,
            action: 'retry',
            detail: `Refused with ${code}.`,
            trace_id: 'trace-1',
            retry_after: wait,
        },
        {
            status,
            headers: {
                'content-type': 'application/problem+json',
                'retry-after': String(wait),
                'x-ratelimit-limit': '10',
                'x-ratelimit-remaining': '0',
                'x-ratelimit-reset': String(wait),
            },
        },
    );

/**
 * The service. `latest` gives the version of each dataset it holds, by dataset id, and `inputs`
 * the versions a derived dataset's version read, by input name. `warnings` gives the warnings of a
 * dataset's version, by dataset id. `answer` may answer a request in its place, as a refusal
 * does.
 */
export const createService = ({
    latest,
    inputs = {},
    warnings = {},
    answer = () => undefined,
}: {
    latest: Record<string, string>;
    inputs?: Record<string, Record<string, StoredVersion>>;
    warnings?: Record<string, readonly Record<string, unknown>[]>;
    answer?: (asked: Asked) => Response | undefined;
}) => {
    const asked: Asked[] = [];
    let left = 60;

    const facts = (dataset: string, version: string) => {
        const read = inputs[dataset];
        const path = `/v2/datasets/${dataset}/versions/${version}`;

        return {
            id: version,
            dataset: { id: dataset, href: `/v2/datasets/${dataset}` },
            cite_as: `${ORIGIN}/v/${version}`,
            built_at: BUILT_AT,
            data_built_at: BUILT_AT,
            sentence: 'Official development assistance from Germany to Kenya.',
            rows_sha256: '0'.repeat(64),
            coverage: { places: 1, from: 2023, to: 2024, series: 1, rows: 2 },
            series: [],
            series_total: 1,
            citation: [{ source: 'OECD DAC2a', licence: 'OECD terms' }],
            files: {
                parquet: {
                    href: `${path}/data?format=parquet`,
                    bytes: PARQUET.length,
                    sha256: createHash('sha256').update(PARQUET).digest('hex'),
                    media_type: 'application/vnd.apache.parquet',
                },
            },
            ...(warnings[dataset] && { warnings: warnings[dataset] }),
            retention: 'temporary',
            expires_at: '2027-01-11T11:30:00Z',
            ...(read && {
                inputs: Object.fromEntries(
                    Object.entries(read).map(([name, { contentVersion }]) => [
                        name,
                        contentVersion,
                    ]),
                ),
            }),
        };
    };

    const reply = (method: string, url: URL): Response => {
        const { pathname } = url;

        if (url.href === STORAGE) {
            return new Response(PARQUET);
        }

        const [, asking] = VERSIONS.exec(pathname) ?? [];

        if (method === 'POST' && asking !== undefined && latest[asking] !== undefined) {
            left -= 1;

            return Response.json(facts(asking, latest[asking]), {
                headers: {
                    'x-ratelimit-limit': '60',
                    'x-ratelimit-remaining': String(left),
                    'x-ratelimit-reset': '30',
                },
            });
        }

        const [, dataset, version] = VERSION.exec(pathname) ?? [];

        if (method === 'GET' && dataset !== undefined && version !== undefined) {
            return Response.json(facts(dataset, version));
        }

        if (method === 'GET' && pathname.endsWith('/data')) {
            return new Response(null, { status: 302, headers: { location: STORAGE } });
        }

        const [, id] = DATASET.exec(pathname) ?? [];

        if (method === 'GET' && id !== undefined && latest[id] !== undefined) {
            return Response.json({
                id,
                latest_version: {
                    id: latest[id],
                    retention: 'temporary',
                    built_at: BUILT_AT,
                    href: `/v2/datasets/${id}/versions/${latest[id]}`,
                },
            });
        }

        return refusal('not_found', 404, 1);
    };

    const fetch: typeof globalThis.fetch = async (input, init) => {
        const request = new Request(input, init);
        const url = new URL(request.url);
        const text = await request.text();
        const one: Asked = {
            route: `${request.method} ${url.origin === ORIGIN ? url.pathname : url.href}`,
            headers: request.headers,
            body: text === '' ? null : JSON.parse(text),
        };

        asked.push(one);

        return answer(one) ?? reply(request.method, url);
    };

    return { asked, fetch, latest };
};
