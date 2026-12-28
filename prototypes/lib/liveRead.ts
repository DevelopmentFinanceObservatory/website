// How a page reads DFO datasets, at build time (./buildRead.ts) and again in the browser when DFO
// stores newer data (./storedCheck.ts). A page's refs.json holds the id and the definition of each
// dataset it reads. A definition never changes, so its id stands for good, and `pnpm register`
// (scripts/register.mts) stores the definitions with DFO. A read asks DFO for the dataset's
// latest version, which DFO builds first when its sources have moved, and takes that version's
// rows. A derived dataset, whose definition names other datasets and the steps DFO runs on them,
// reads the same way. A version whose warnings say DFO left out rows is refused, unless its source
// expects the warning.
import type { Client, Dataset } from '@developmentfinance/client';
import type { Row } from '@developmentfinance/client/types';

import { type Lane, liveClient, pacer, READ_CONCURRENCY } from './pacing.ts';
import { recordOf } from './record.ts';

export { READ_CONCURRENCY };

/** How long each read in the browser may take before the page keeps its built figures. One waits
 *  on a build when DFO's stored version is no longer fresh. */
export const STORED_TIMEOUT_MS = 10_000;

/** One read of refs.json: the dataset's id and the definition it stands for, as DFO stores it.
 *  `question`, `code` and `sentence` say in words what the read is. */
export type Ref = {
    dataset: string;
    definition: Readonly<Record<string, unknown>>;
    question?: string;
    code?: string;
    sentence?: string;
};

/**
 * The warnings of a version (contract/v2 `x-warning-codes`) that say DFO left out rows it was
 * asked for or served a step over few of them: a conversion without a rate or a deflator, a source
 * that did not answer or that DFO withholds, a step that dropped members or rows, a step served
 * with under half of its combinations, and a version with no rows. `COVERAGE_CODE` is not among
 * them.
 */
export const LEFT_OUT_CODES = [
    'combinations_missing',
    'currency_unmapped_omitted',
    'deflator_missing_omitted',
    'empty_result',
    'members_left_out',
    'observations_withdrawn',
    'un_system_unavailable',
    'withheld_by_registry',
] as const;

export type LeftOutCode = (typeof LEFT_OUT_CODES)[number];

/** The warning that the rows have less than the definition asks for: the source holds nothing for a
 *  place or year, or DFO left out figures it knows to be wrong. A build logs it and goes on. */
export const COVERAGE_CODE = 'coverage_below_scope';

/** One read: a dataset's id, and for a derived dataset the id of each input its definition
 *  names. With `facts`, the read also asks for what DFO states of the version it took. `expects`
 *  names the warnings of rows left out that the page's figures allow for. */
export type LiveSource = {
    dataset: string;
    inputs?: Readonly<Record<string, string>>;
    facts?: true;
    expects?: readonly LeftOutCode[];
};

/** Whether `value` is a dataset's id, as `Client.fetch` takes one. */
export const isDatasetId = (value: unknown): value is `spec_${string}` =>
    typeof value === 'string' && value.startsWith('spec_');

/** What DFO states of a version, as far as the pages use it: the `cv_` id of each input a derived
 *  version read, by input name, when its data were built, and the params of its warnings by code,
 *  such as how many combinations a step had. */
export type VersionFacts = {
    inputs: Readonly<Record<string, string>>;
    dataBuiltAt: string | null;
    warnings: Readonly<Record<string, Readonly<Record<string, unknown>>>>;
};

/** A dataset read, with its version's facts when the source is derived or asks for them. */
export type ReadDataset = { data: Dataset; facts: VersionFacts | null };

/** A version DFO built without some of its rows, for a reason its source does not expect. */
export class RowsLeftOutError extends Error {
    readonly dataset: string;
    readonly codes: readonly string[];

    constructor(dataset: string, warnings: readonly { code: string; message: string }[]) {
        super(
            `The version of ${dataset} lacks rows: ${warnings.map(({ code, message }) => `${code}, ${message}`).join('; ')}`,
        );
        this.name = 'RowsLeftOutError';
        this.dataset = dataset;
        this.codes = warnings.map(({ code }) => code);
    }
}

/** The warnings of `data` that say rows were left out. */
export const leftOutWarnings = (data: Dataset): { code: LeftOutCode; message: string }[] =>
    data.warnings.flatMap(({ code, message }) => {
        const known = LEFT_OUT_CODES.find((each) => each === code);

        return known === undefined ? [] : [{ code: known, message }];
    });

/** One read of a page's sources: each one's rows, and what the read holds beside them. */
export type SourcesRead<K extends string> = {
    rows: Record<K, Row[]>;
    reads: Record<K, ReadDataset>;
};

/** The part of a client a read uses. */
export type Fetcher = Pick<Client, 'fetch' | 'request'>;

/** A page's derivation: its figures from each read's rows. `reads` carries what a read holds
 *  beside its rows, such as its sources. */
export type Derive<K extends string, T> = (
    rows: Record<K, Row[]>,
    reads: Record<K, ReadDataset>,
) => T;

type CallOptions = { signal?: AbortSignal; timeout?: number };

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value);

const isTextRecord = (value: unknown): value is Record<string, string> =>
    isRecord(value) && Object.values(value).every((entry) => typeof entry === 'string');

/**
 * The read of `refs`' entry `key`, with its inputs when the definition is derived, and the
 * warnings of rows left out it `expects`.
 *
 * @throws When refs.json holds no such entry.
 */
export const sourceOf = (
    refs: Readonly<Record<string, Ref>>,
    key: string,
    expects?: readonly LeftOutCode[],
): LiveSource => {
    const ref = refs[key];

    if (ref === undefined) {
        throw new Error(`refs.json holds no ${key}`);
    }

    const { inputs } = ref.definition;

    return {
        dataset: ref.dataset,
        ...(isTextRecord(inputs) && { inputs }),
        ...(expects && { expects }),
    };
};

/** The facts DFO states of the version `data` holds.
 *  @throws When the answer is no version's facts. */
const readFacts = async (
    client: Fetcher,
    data: Dataset,
    options: CallOptions,
): Promise<VersionFacts> => {
    const { specId, contentVersion } = versionOf(data);
    const path = `/datasets/${specId}/versions/${contentVersion}`;
    const response = await client.request('GET', path, options);
    const facts: unknown = response.status === 200 ? response.json() : undefined;

    if (!isRecord(facts) || facts.id !== contentVersion) {
        throw new Error(`GET ${path} answered ${response.status}, not the version's facts.`);
    }

    return {
        inputs: isTextRecord(facts.inputs) ? facts.inputs : {},
        dataBuiltAt: typeof facts.data_built_at === 'string' ? facts.data_built_at : null,
        warnings: Object.fromEntries(
            (Array.isArray(facts.warnings) ? facts.warnings : []).flatMap((warning: unknown) =>
                isRecord(warning) && typeof warning.code === 'string'
                    ? [[warning.code, isRecord(warning.params) ? warning.params : {}]]
                    : [],
            ),
        ),
    };
};

/** One dataset version a read took: the dataset and the content version DFO served. */
export type StoredVersion = { specId: string; contentVersion: string };

/** The dataset version `data`, a read of one dataset, holds.
 *  @throws When it holds other than one version of one dataset. */
export const versionOf = (data: Dataset): StoredVersion => {
    const [member, ...others] = data.ref.members;

    if (member === undefined || others.length > 0 || !('dataset' in member)) {
        throw new Error('The read holds other than one version of one dataset.');
    }

    return { specId: member.dataset, contentVersion: member.version };
};

/**
 * Reads the latest version of each of `sources` in `lane`, the page's pacer unless given, with no
 * fallback. Once a read fails no other read starts. `timeout` bounds each read, STORED_TIMEOUT_MS
 * unless given. `client` stands in for the anonymous one on the production API, as a test does.
 * The reads may take one dataset at two versions, so a caller checks them (`splitVersions`,
 * ./versions.ts) before it derives figures from the rows.
 *
 * @throws {RowsLeftOutError} When a version's warnings say rows were left out and its source
 *   expects no such warning.
 * @throws A read's error, such as a `DfoTimeoutError`.
 */
export const readSources = async <K extends string>(
    sources: Record<K, LiveSource>,
    {
        client = liveClient(),
        signal,
        timeout = STORED_TIMEOUT_MS,
        lane = pacer,
    }: { client?: Fetcher; signal?: AbortSignal; timeout?: number; lane?: Lane } = {},
): Promise<SourcesRead<K>> => {
    // Object.keys widens to string. These are the keys of `sources`.
    const keys = Object.keys(sources) as K[];
    const options = { ...(signal && { signal }), timeout };
    let failed = false;
    const readOne = (key: K) =>
        lane.run(async () => {
            if (failed) {
                throw new Error('An earlier read failed.');
            }

            try {
                const { dataset, inputs, facts, expects = [] } = sources[key];

                if (!isDatasetId(dataset)) {
                    throw new Error(`${dataset} is not a dataset's id.`);
                }

                const data = await client.fetch(dataset, options);
                const refused = leftOutWarnings(data).filter(({ code }) => !expects.includes(code));

                if (refused.length > 0) {
                    throw new RowsLeftOutError(dataset, refused);
                }

                return {
                    data,
                    rows: await data.toRows(),
                    facts:
                        inputs !== undefined || facts
                            ? await readFacts(client, data, options)
                            : null,
                };
            } catch (error) {
                failed = true;
                throw error;
            }
        }, signal);
    const done = await Promise.all(keys.map(readOne));
    const byKey = new Map(keys.map((key, index) => [key, done[index]!]));

    return {
        rows: recordOf(keys, (key) => byKey.get(key)!.rows),
        reads: recordOf(keys, (key): ReadDataset => {
            const { data, facts } = byKey.get(key)!;

            return { data, facts };
        }),
    };
};
