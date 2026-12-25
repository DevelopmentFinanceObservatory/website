/**
 * Closed runs of years as dfo-apis and the assistant send them: ascending,
 * apart, each `{ from, to }` with both ends in it. A currency's base years
 * come so, since a year with no exchange rate splits them.
 */

export type YearSpan = { from: number; to: number };

/** The years of `spans`, newest first. */
export const yearsIn = (spans: readonly YearSpan[]): number[] =>
    spans
        .flatMap(({ from, to }) =>
            Array.from({ length: to - from + 1 }, (_, index) => from + index),
        )
        .toReversed();

/** The spans in words: "2000 to 2023, and 2025", "2021 and 2024". */
export const yearSpansText = (spans: readonly YearSpan[]): string => {
    const texts = spans.map(({ from, to }) => (from === to ? `${from}` : `${from} to ${to}`));

    if (texts.length < 2) return texts.join('');

    const comma = texts.length > 2 || spans.some(({ from, to }) => from < to) ? ',' : '';

    return `${texts.slice(0, -1).join(', ')}${comma} and ${texts.at(-1)}`;
};
