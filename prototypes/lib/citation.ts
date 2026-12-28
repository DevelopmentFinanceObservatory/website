// The citation line of a read whose figures DFO passes through as the source published them. DFO
// states a version's sources and when its data were built, and the page composes the line in the
// form of the site's citation guide: the sources, the year, and DFO as the route.
import type { ReadDataset } from './liveRead.ts';

/** Names joined as a sentence lists them: "A", "A and B", "A, B and C". */
const joined = (names: readonly string[]): string =>
    names.length < 2
        ? names.join('')
        : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;

/**
 * The citation line of `read`, such as "OECD DAC1 (2026), via the Development Finance
 * Observatory". The read's source must ask for its `facts`.
 *
 * @throws When the version names no source, or its facts no build time.
 */
export const citationLine = ({ data, facts }: ReadDataset): string => {
    const names = data.citation.sources.map(({ label }) => label).filter((label) => label !== '');
    const year = facts?.dataBuiltAt?.slice(0, 4);

    if (names.length === 0 || year === undefined) {
        throw new Error(
            'The version names no source or no build time, so the page cannot cite it.',
        );
    }

    return `${joined(names)} (${year}), via the Development Finance Observatory`;
};
