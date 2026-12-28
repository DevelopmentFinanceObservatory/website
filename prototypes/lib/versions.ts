// The dataset versions a page's reads took, and the rule that one page shows each dataset at one
// version. The build (./buildRead.ts) records them for each source; the browser's read again
// (./storedCheck.ts) holds to the same rule. This module imports nothing that runs on the server
// only, so the browser chunk stays small.
import { type LiveSource, type ReadDataset, type StoredVersion, versionOf } from './liveRead.ts';
import { recordOf } from './record.ts';

export type { StoredVersion } from './liveRead.ts';

/** The base dataset versions behind each of a page's reads, by source key. */
export type SourceVersions<K extends string = string> = Record<K, StoredVersion[]>;

/**
 * The base dataset versions a read took: the read's own, or for a derived dataset the version of
 * each input DFO ran its steps on, since a derived version moves only when an input does.
 *
 * @throws When a derived version's facts leave out an input its definition names.
 */
const versionsOf = ({ dataset, inputs }: LiveSource, read: ReadDataset): StoredVersion[] =>
    inputs === undefined
        ? [versionOf(read.data)]
        : Object.entries(inputs).map(([name, specId]) => {
              const contentVersion = read.facts?.inputs[name];

              if (contentVersion === undefined) {
                  throw new Error(`The version of ${dataset} names no input ${name}.`);
              }

              return { specId, contentVersion };
          });

/** The base dataset versions behind each read, by the source's key. */
export const versionsRead = <K extends string>(
    sources: Readonly<Record<K, LiveSource>>,
    reads: Readonly<Record<K, ReadDataset>>,
): SourceVersions<K> =>
    // Object.keys widens to string. These are the keys of `sources`.
    recordOf(Object.keys(sources) as K[], (key) => versionsOf(sources[key], reads[key]));

/**
 * Each dataset the reads took at more than one version, with those versions sorted, as when DFO
 * stored a new version between two reads of one build. A build that shows such reads side by side
 * mixes two releases.
 */
export const splitVersions = (...reads: readonly SourceVersions[]): Map<string, string[]> => {
    const bySpec = new Map<string, Set<string>>();

    for (const sources of reads) {
        for (const { specId, contentVersion } of Object.values(sources).flat()) {
            bySpec.set(specId, (bySpec.get(specId) ?? new Set()).add(contentVersion));
        }
    }

    return new Map(
        [...bySpec]
            .filter(([, versions]) => versions.size > 1)
            .map(([specId, versions]) => [specId, [...versions].toSorted()]),
    );
};

/**
 * Checks that the reads took each dataset at one version.
 *
 * @throws An error naming `page`, each split dataset and its versions.
 */
export const checkOneVersionPerSpec = (page: string, ...reads: readonly SourceVersions[]): void => {
    const split = splitVersions(...reads);

    if (split.size > 0) {
        const named = [...split]
            .map(([specId, versions]) => `${specId} at ${versions.join(' and ')}`)
            .join('; ');

        throw new Error(`The read of ${page} took one dataset at two versions: ${named}.`);
    }
};
