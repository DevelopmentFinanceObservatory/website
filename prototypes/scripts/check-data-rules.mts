// The rules `pnpm check:data` applies to one parsed data file, apart from the
// file walk so a test can feed each rule a bad value.
import { createHash } from 'node:crypto';

const SDK = /^(?:@developmentfinance\/client@|development-finance==)\d+\.\d+\.\d+\S*$/;
const UTC_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/;

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value);

/** One thing wrong with a data file: a stable `code` for tests and tooling, and a message for people. */
export type Problem = { code: string; message: string };

const problem = (code: string, message: string): Problem => ({ code, message });

const DATASET_ID = /^spec_[0-9a-f]{32}$/;

/** A definition as DFO's v2 stores it, which always carries its identity version. */
const isDefinition = (value: unknown): value is Record<string, unknown> =>
    isRecord(value) && value.identity_version === 2;

/** `value` as JSON with the keys of every object sorted and no spaces, the bytes DFO hashes. */
const canonicalJson = (value: unknown): string =>
    JSON.stringify(value, (_key, held: unknown) =>
        isRecord(held)
            ? Object.fromEntries(Object.entries(held).toSorted(([a], [b]) => (a < b ? -1 : 1)))
            : held,
    );

/** The id of the dataset `definition` defines, as DFO derives it. */
export const datasetIdOf = (definition: Readonly<Record<string, unknown>>): string =>
    `spec_${createHash('sha256').update(canonicalJson(definition)).digest('hex').slice(0, 32)}`;

/**
 * What is wrong with the `data` of refs.json, empty when it is sound. It maps each read key to
 * `{ dataset, definition }`, where the definition hashes to the dataset's id, and holds every dataset a derived definition names as an input, so
 * `pnpm register` can store them all.
 */
const refProblems = (data: unknown): Problem[] => {
    if (!isRecord(data) || Object.keys(data).length === 0) {
        return [problem('data_not_map', '"data" must map each read key to its dataset')];
    }

    const held = new Set(
        Object.values(data).map((entry) => (isRecord(entry) ? entry.dataset : undefined)),
    );

    return Object.entries(data).flatMap(([key, entry]) => {
        const found: Problem[] = [];
        const { dataset, definition } = isRecord(entry) ? entry : {};

        if (typeof dataset !== 'string' || !DATASET_ID.test(dataset)) {
            found.push(problem('dataset_invalid', `data.${key}.dataset must be a spec_ id`));
        }

        if (!isDefinition(definition)) {
            found.push(
                problem(
                    'definition_invalid',
                    `data.${key}.definition must be the dataset's definition, with identity_version 2`,
                ),
            );

            return found;
        }

        if (found.length === 0 && datasetIdOf(definition) !== dataset) {
            found.push(
                problem(
                    'dataset_mismatch',
                    `data.${key}.definition defines ${datasetIdOf(definition)}, not ${String(dataset)}`,
                ),
            );
        }

        for (const input of isRecord(definition.inputs) ? Object.values(definition.inputs) : []) {
            if (!held.has(input)) {
                found.push(
                    problem(
                        'input_missing',
                        `data.${key} reads ${String(input)}, which no entry of the file defines`,
                    ),
                );
            }
        }

        return found;
    });
};

/** The query config of a page: the datasets its build reads. */
const REFS_FILE = 'refs.json';

/**
 * What is wrong with a data file named `name` under a page that reads DFO at build time, empty
 * when it is sound. The page's figures from DFO come from the build's reads, so the repository
 * holds only its refs.json and data from outside DFO, which says so: its `provenance.outside`
 * names each source it comes from, as a list of non-empty strings.
 */
export const buildPageProblems = (name: string, value: unknown): Problem[] => {
    if (name === REFS_FILE) {
        return [];
    }

    const provenance = isRecord(value) ? value.provenance : undefined;
    const outside = isRecord(provenance) ? provenance.outside : undefined;

    return Array.isArray(outside) &&
        outside.length > 0 &&
        outside.every((source) => typeof source === 'string' && source.trim() !== '')
        ? []
        : [
              problem(
                  'build_page_not_outside',
                  `the page reads DFO at build time (_lib/build.ts), so a data file other than ${REFS_FILE} must hold data from outside DFO and name its sources in provenance.outside`,
              ),
          ];
};

/**
 * What is wrong with one parsed file, empty when it is a valid envelope. `name` is the file's base
 * name, which selects the extra rules for `refs.json`.
 */
export const problems = (value: unknown, name = ''): Problem[] => {
    if (!isRecord(value)) {
        return [problem('not_object', 'is not a JSON object')];
    }

    const found: Problem[] = [];
    const { provenance } = value;

    if (!('data' in value)) {
        found.push(problem('no_data', 'has no "data"'));
    }

    if (!isRecord(provenance)) {
        return [...found, problem('no_provenance', 'has no "provenance" object')];
    }

    if (typeof provenance.sdk !== 'string' || !SDK.test(provenance.sdk)) {
        found.push(
            problem(
                'sdk_invalid',
                'provenance.sdk must be "@developmentfinance/client@<version>" or "development-finance==<version>"',
            ),
        );
    }

    if (typeof provenance.query !== 'string' || provenance.query.trim() === '') {
        found.push(
            problem('query_invalid', 'provenance.query must name the question or call made'),
        );
    }

    const { retrieved } = provenance;

    if (
        typeof retrieved !== 'string' ||
        !UTC_TIME.test(retrieved) ||
        Number.isNaN(Date.parse(retrieved))
    ) {
        found.push(
            problem(
                'retrieved_invalid',
                'provenance.retrieved must be an ISO 8601 UTC time such as 2026-11-16T09:30:00.000Z',
            ),
        );
    }

    if (name === REFS_FILE) {
        found.push(...refProblems(value.data));
    }

    return found;
};
