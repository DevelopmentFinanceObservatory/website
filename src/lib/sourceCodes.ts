/** A publisher's series code ("World Bank code DT.TDS.DEGG.CD"), in the one shape Search and a
 *  card's description both serve. `exact` is true when the code names the whole of what lists it.
 */

export type SourceCode = { provenance: string; code: string; exact?: boolean | null };

/** `exact` is true when each code names the whole of what lists it. Otherwise that is built from
 *  them. `more` counts the codes a publisher does not list. */
export type SourceCodeGroups = {
    exact: boolean;
    publishers: { publisher: string; codes: string[]; more: number }[];
};

export type SourceCodePart = { text: string } | { code: string };

const LISTED = 3;

const UNNAMED = 'Source';

export const groupSourceCodes = (
    entries: readonly SourceCode[],
    publisherOf: (provenance: string) => string | null,
): SourceCodeGroups | null => {
    const exactCodes = entries.filter((entry) => entry.exact);
    const shown = exactCodes.length > 0 ? exactCodes : entries;
    const byPublisher = new Map<string, string[]>();

    for (const entry of shown) {
        const publisher = publisherOf(entry.provenance) || UNNAMED;

        byPublisher.set(publisher, [...(byPublisher.get(publisher) ?? []), entry.code]);
    }

    return shown.length === 0
        ? null
        : {
              exact: exactCodes.length > 0,
              publishers: [...byPublisher].map(([publisher, codes]) => ({
                  publisher,
                  codes: codes.slice(0, LISTED),
                  more: Math.max(codes.length - LISTED, 0),
              })),
          };
};

/** "World Bank code DT.TDS.DEGG.CD", or "Built from World Bank codes A, B and C" when no code names
 *  the whole. */
export const sourceCodeParts = ({ exact, publishers }: SourceCodeGroups): SourceCodePart[] => {
    const parts: SourceCodePart[] = exact ? [] : [{ text: 'Built from ' }];

    publishers.forEach(({ publisher, codes, more }, at) => {
        if (at > 0) {
            parts.push({ text: at === publishers.length - 1 ? ' and ' : ', ' });
        }

        parts.push({ text: `${publisher} ${codes.length + more === 1 ? 'code' : 'codes'} ` });
        codes.forEach((code, index) => {
            if (index > 0) {
                parts.push({ text: index === codes.length - 1 && more === 0 ? ' and ' : ', ' });
            }

            parts.push({ code });
        });

        if (more > 0) {
            parts.push({ text: ` and ${more} more` });
        }
    });

    return parts;
};

export const sourceCodeChips = ({
    publishers,
}: SourceCodeGroups): { codes: string[]; more: number } => ({
    codes: publishers.flatMap((publisher) => publisher.codes),
    more: publishers.reduce((total, publisher) => total + publisher.more, 0),
});

export const sourceCodeText = (groups: SourceCodeGroups): string =>
    sourceCodeParts(groups)
        .map((part) => ('code' in part ? part.code : part.text))
        .join('');
