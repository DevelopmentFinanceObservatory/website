// How a page reads DFO data at build time. Each build-read page exports a `BuildPage`, whose
// `build` does all the page's DFO work, mostly through `readNewest`, which reads the page's
// sources through `readSources` (./liveRead.ts) at DFO's latest versions, with no fallback.
// `pnpm read` (scripts/read.mts) runs every page's `build` in one Node process before
// `next build` and writes each result to .build-data/ (./buildData.ts), which the page's server
// components render with `data-read-tier="built"`. Any failed read or refused derivation throws,
// so the build stops and production keeps the last good deploy.
//
// The build is often the first reader after DFO takes in new data. A version request then starts a
// build of the dataset and the client waits for it, so a read never returns a version DFO holds to
// be out of date, and each read may take BUILD_TIMEOUT_MS.
//
// Build reads use their own anonymous client on the production API and their own pacer, at most
// READ_CONCURRENCY reads at once across every page, whose `fetch` holds a version request once the
// address's allowance is spent (./pacing.ts). This module runs on the server only. The client
// components of a page take its result as props.
//
// A page whose figures come only from datasets read here reads them through `readChecked`, which
// also records the version read of every base dataset behind the figures, so a check in the browser
// can tell whether DFO has stored newer data since the build.
import { Client } from '@developmentfinance/client';
import { DfoError } from '@developmentfinance/client/errors';
import type { StoredVersionsJson } from '@developmentfinance/client/types';

import {
    type Derive,
    type Fetcher,
    COVERAGE_CODE,
    leftOutWarnings,
    type LiveSource,
    readSources,
    type SourcesRead,
} from './liveRead.ts';
import { ATTEMPT_TIMEOUT_MS, createPacer, type Lane, pause, READ_CONCURRENCY } from './pacing.ts';
import {
    checkOneVersionPerSpec,
    type SourceVersions,
    splitVersions,
    versionsRead,
} from './versions.ts';

/** How long each build read may take, a dataset's build and a wait for the allowance included. */
export const BUILD_TIMEOUT_MS = 10 * 60_000;

/** How many times the build's client sends a refused request again. DFO allows an address 10
 *  dataset builds a minute, so a build that meets many datasets due for one is refused and waits
 *  for the next minute more than once. */
export const BUILD_RETRIES = 8;

/** How many times the build takes a read that fails with an error the client marks retryable. The
 *  client sends a refused request again itself, but not one whose build job failed, as when DFO is
 *  at its limit of builds, and one such failure would cancel the deploy. The Python half of the
 *  build reads by the same rule (`Reads.fetch` in
 *  app/debt-thresholds/_data/pipeline/sources/reads.py). */
export const READ_ATTEMPTS = 4;

/** The wait before the second attempt of a read, in milliseconds. Each later wait is twice the one
 *  before it, and none is shorter than the wait DFO asks for. */
export const FIRST_WAIT_MS = 10_000;

export { checkOneVersionPerSpec, type SourceVersions, type StoredVersion } from './versions.ts';

/** One complete read of a page's sources: what the page made of the rows, and the base dataset
 *  versions behind each source. */
export type SourcedRead<K extends string, T> = { value: T; sources: SourceVersions<K> };

export type BuildRead<K extends string, T> = SourcedRead<K, T> & {
    /** When the read finished, in UTC, as an ISO 8601 time, for the page to print. */
    retrieved: string;
};

/**
 * The User-Agent every client the build creates sends, so DFO's analytics counts the build's
 * reads as internal traffic. The website's proxy forwards a caller's User-Agent and X-DFO-Client
 * to DFO, and the SDKs refuse a caller-set X-DFO-Client, so the User-Agent carries the name. The
 * Python half of the build sends the same value (BUILD_USER_AGENT in
 * app/debt-thresholds/_data/pipeline/stored.py). A browser client sends none of it.
 */
export const BUILD_USER_AGENT = 'dfo-prototypes-build/1';

/** The build's pacer, apart from the browser pages', which every page's reads share. */
const buildPacer = createPacer({ limit: READ_CONCURRENCY });

/** The build's lane, which every page's reads run in. */
export const buildLane: Lane = buildPacer;

/** An anonymous client on the production API that sends BUILD_USER_AGENT and waits for the
 *  allowance, as every client the build creates does (`fetch` stands in for the build pacer's, as
 *  a test does). */
export const createBuildClient = ({
    fetch = buildPacer.fetch,
}: { fetch?: typeof globalThis.fetch } = {}): Client =>
    new Client({
        apiKey: false,
        headers: { 'User-Agent': BUILD_USER_AGENT },
        attemptTimeout: ATTEMPT_TIMEOUT_MS,
        maxRetries: BUILD_RETRIES,
        fetch,
    });

let client: Client | undefined;

/** The build's shared client. Built on first use. */
const buildClient = (): Client => {
    client ??= createBuildClient();

    return client;
};

export type BuildReadOptions = {
    /** Stands in for the build's client, as a test does. */
    client?: Fetcher;
    /** Stands in for the build's lane. */
    lane?: Lane;
    timeout?: number;
    /** Stands in for the clock. */
    now?: () => number;
    /** Stands in for the wait between two attempts of a read. */
    sleep?: (ms: number) => Promise<void>;
};

/** `client` with a `fetch` that takes a read again, READ_ATTEMPTS times in all, when it fails with
 *  an error the client marks retryable. The attempts and the waits between them share the `timeout`
 *  of the call, and a wait that would pass it rejects with the read's error. */
const readingAgain = (
    client: Fetcher,
    { now, sleep }: Required<Pick<BuildReadOptions, 'now' | 'sleep'>>,
): Fetcher => ({
    request: (...args) => client.request(...args),
    fetch: async (dataset, { timeout = BUILD_TIMEOUT_MS, ...options }) => {
        const deadline = now() + timeout;

        for (let attempt = 1; ; attempt += 1) {
            try {
                return await client.fetch(dataset, { ...options, timeout: deadline - now() });
            } catch (error) {
                if (!(error instanceof DfoError && error.retryable) || attempt === READ_ATTEMPTS) {
                    throw error;
                }

                const wait = Math.max(FIRST_WAIT_MS * 2 ** (attempt - 1), error.retryAfterMs ?? 0);

                if (now() + wait >= deadline) {
                    throw error;
                }

                console.info(`${dataset}: ${error.code}; reading again in ${wait / 1000} s.`);
                await sleep(wait);
            }
        }
    },
});

/**
 * Runs `readOnce` with the time it may take, and stamps its result. A page whose reads run
 * outside `readSources`, such as in a child process, reads them here.
 *
 * @throws An error naming `page`, whose cause is the read's failure.
 */
export const stamped = async <K extends string, T>(
    page: string,
    readOnce: (timeout: number) => Promise<SourcedRead<K, T>>,
    { timeout = BUILD_TIMEOUT_MS, now = Date.now }: Pick<BuildReadOptions, 'timeout' | 'now'> = {},
): Promise<BuildRead<K, T>> => {
    try {
        const { value, sources } = await readOnce(timeout);

        return { value, retrieved: new Date(now()).toISOString(), sources };
    } catch (error) {
        throw new Error(`The build read of ${page} failed, so the build stops.`, {
            cause: error,
        });
    }
};

/** Logs each warning of rows left out that a source expects, and of coverage below what a
 *  definition asks for, with the counts DFO states, such as the `present` and `expected`
 *  combinations of a step. */
const logExpected = <K extends string>(page: string, reads: SourcesRead<K>['reads']) => {
    for (const [key, { data }] of Object.entries<SourcesRead<K>['reads'][K]>(reads)) {
        const coverage = data.warnings.filter(({ code }) => code === COVERAGE_CODE);

        for (const { code, message, params } of [...leftOutWarnings(data), ...coverage]) {
            console.info(`${page}: ${key}: ${code} ${JSON.stringify(params ?? {})}: ${message}`);
        }
    }
};

/**
 * Reads `sources` at DFO's latest versions and derives the page's figures. A read that fails with
 * an error the client marks retryable is taken again (READ_ATTEMPTS). When the reads took one
 * dataset at two versions, as when DFO stored a new one between two of them, it reads every source
 * once more, before the derivation sees rows of two releases.
 *
 * @throws An error naming `page`, whose cause is a read's failure, the derivation's refusal, or a
 *  dataset still split between two versions.
 */
export const readNewest = <K extends string, T>(
    page: string,
    sources: Record<K, LiveSource>,
    derive: Derive<K, T>,
    {
        client = buildClient(),
        lane = buildLane,
        now = Date.now,
        sleep = (ms) => pause(ms, undefined),
        timeout: limit,
    }: BuildReadOptions = {},
): Promise<BuildRead<K, T>> =>
    stamped(
        page,
        async (timeout) => {
            const again = readingAgain(client, { now, sleep });
            const readOnce = () => readSources(sources, { client: again, timeout, lane });
            let read = await readOnce();
            let versions = versionsRead(sources, read.reads);

            if (splitVersions(versions).size > 0) {
                console.info(`${page}: DFO stored newer data during the read; reading again.`);
                read = await readOnce();
                versions = versionsRead(sources, read.reads);
            }

            checkOneVersionPerSpec(page, versions);
            logExpected(page, read.reads);

            return { value: derive(read.rows, read.reads), sources: versions };
        },
        { timeout: limit, now },
    );

/** A build read with the version of every base dataset it took, which the page compares with a
 *  check in the browser. */
export type CheckedRead<K extends string, T> = BuildRead<K, T> & {
    /** The versions read, as `StoredVersions.toJSON()` writes a check of them. */
    stored: StoredVersionsJson;
};

/** The versions of `sources` as `StoredVersions.toJSON()` writes a check: one head per
 *  dataset, sorted by id. */
const storedJson = (sources: SourceVersions): StoredVersionsJson => {
    const heads = new Map(
        Object.values(sources)
            .flat()
            .map(({ specId, contentVersion }) => [specId, contentVersion]),
    );

    return {
        format_version: 2,
        heads: [...heads]
            .toSorted(([a], [b]) => (a < b ? -1 : 1))
            .map(([spec_id, content_version]) => ({ spec_id, content_version })),
    };
};

/**
 * Reads `sources` as `readNewest` does and records the versions read, for the page's check in the
 * browser (./storedCheck.ts). A version DFO stores after the read differs from the record, so the
 * visitors' checks see it and read again.
 *
 * @throws As `readNewest`.
 */
export const readChecked = async <K extends string, T>(
    page: string,
    sources: Record<K, LiveSource>,
    derive: Derive<K, T>,
    options: BuildReadOptions = {},
): Promise<CheckedRead<K, T>> => {
    const read = await readNewest(page, sources, derive, options);

    return { ...read, stored: storedJson(read.sources) };
};

/** One build-read page: its name, which names its file in .build-data/, and the function that
 *  does all its build-time DFO work and returns JSON-serialisable data. `options` carries the
 *  lane the build shares across pages, for `build` to pass to `readNewest`. */
export type BuildPage<T> = {
    name: string;
    build: (options?: BuildReadOptions) => Promise<T>;
};
