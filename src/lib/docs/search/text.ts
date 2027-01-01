/**
 * Fumadocs slices each passage from the page's Markdown source, so it keeps the corpus contract's
 * block syntax and inline Markdown.
 */

const ALERT_MARKER = /^\[!(?:NOTE|TIP|IMPORTANT|WARNING|CAUTION)\][ \t]*/i;
const TABS_LINE = /^(?::::tabs|::tab\{[^}]*\}|:::)\s*$/;
const QUOTE = /^(?:>[ \t]?)+/;

const cells = (line: string): string[] =>
    line
        .trim()
        .replace(/^\||\|$/g, '')
        .split('|')
        .map((cell) => cell.trim());

/**
 * Takes a header row, its separator, then one row, as Fumadocs' `tableRowToStructuredData` writes
 * it.
 */
const tableRowText = (markdown: string): string => {
    const lines = markdown.split('\n').filter((line) => line.trim());
    const header = lines.length >= 3 ? cells(lines[0]!) : [];
    const row = cells(lines.at(-1) ?? '');

    return row
        .map((cell, index) => (header[index] ? `${header[index]}: ${cell}` : cell))
        .filter((pair) => pair.trim())
        .join('; ');
};

const inlineText = (text: string): string =>
    text
        .replace(/(\*\*|__)(.+?)\1/g, '$2')
        .replace(/(?<![\w*])[*_](?!\s)(.+?)(?<!\s)[*_](?![\w*])/g, '$1')
        .replace(/`([^`]+)`/g, '$1');

/**
 * The result is in normal form C. `table` marks a table-row record, whose cells come out as
 * `Header: cell` pairs.
 */
export const passageText = (markdown: string, { table = false } = {}): string => {
    if (table) {
        return inlineText(tableRowText(markdown)).normalize('NFC');
    }

    const lines = markdown
        .split('\n')
        .map((line) => line.replace(QUOTE, '').replace(ALERT_MARKER, '').trim())
        .filter((line) => line && !TABS_LINE.test(line));

    return inlineText(lines.join(' ')).replace(/\s+/g, ' ').trim().normalize('NFC');
};

export const EXCERPT_LENGTH = 160;

const WORD = '[\\p{L}\\p{M}\\p{N}]';

/** The words a result can mark: two letters or more, lower case, once each, in normal form C. */
export const queryTerms = (query: string): string[] => [
    ...new Set(
        query
            .normalize('NFC')
            .toLowerCase()
            .split(/[^\p{L}\p{M}\p{N}]+/u)
            .filter((word) => [...word].length >= 2),
    ),
];

export const termsIn = (text: string, terms: readonly string[]): number => {
    const words = text
        .normalize('NFC')
        .toLowerCase()
        .split(/[^\p{L}\p{M}\p{N}]+/u);

    return terms.filter((term) => words.some((word) => word.startsWith(term))).length;
};

/**
 * `[start, end)` offsets of each whole word that a query word starts (`pin` marks `pinned`). `text`
 * must be in normal form C, which passageText and excerptOf return.
 */
export const matchRanges = (text: string, query: string): [number, number][] => {
    const terms = queryTerms(query)
        .toSorted((a, b) => b.length - a.length)
        .map((term) => term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));

    if (terms.length === 0) {
        return [];
    }

    const pattern = new RegExp(`(?<!${WORD})(?:${terms.join('|')})${WORD}*`, 'giu');

    return [...text.normalize('NFC').matchAll(pattern)].map((match) => [
        match.index,
        match.index + match[0].length,
    ]);
};

const wordStart = (text: string, index: number, window: number): number => {
    if (index <= 0) {
        return 0;
    }

    const start = text.lastIndexOf(' ', index - 1) + 1;

    return index - start > window ? index : start;
};

const whole = (text: string, index: number): number => {
    const code = text.charCodeAt(index);

    return code >= 0xdc00 && code <= 0xdfff ? index - 1 : index;
};

/**
 * About `max` characters around the first match, cut at word boundaries where a space lies in
 * reach. The result is in normal form C.
 */
export const excerptOf = (source: string, query: string, max = EXCERPT_LENGTH): string => {
    const text = source.normalize('NFC');

    if (text.length <= max) {
        return text;
    }

    const first = matchRanges(text, query)[0];
    const window = Math.floor(max / 4);
    let start = 0;

    if (first && first[1] > max - 20) {
        start = whole(text, wordStart(text, first[0] - window, window));

        if (start + max > text.length) {
            const space = text.indexOf(' ', text.length - max);
            const tail = space === -1 ? text.length - max : space + 1;

            start = whole(
                text,
                Math.max(text.length - max, Math.min(tail, wordStart(text, first[0], window))),
            );
        }
    }

    let end = Math.min(start + max, text.length);

    if (end < text.length) {
        const cut = text.lastIndexOf(' ', end);
        const keep = Math.max(start + max / 2, first?.[1] ?? 0);

        end = whole(text, cut >= keep ? cut : end);
    }

    return `${start > 0 ? '…' : ''}${text.slice(start, end).trim()}${end < text.length ? '…' : ''}`;
};

/**
 * The ancestors of each heading and itself, without the level-1 title. A body whose ATX headings do
 * not match `headings` one to one gives each heading a path of its text alone.
 */
export const headingPaths = (
    markdown: string,
    headings: { id: string; content: string }[],
): Map<string, string[]> => {
    const levels: number[] = [];
    let fence: string | undefined;

    for (const line of markdown.split('\n')) {
        const mark = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];

        if (mark) {
            fence =
                fence === undefined
                    ? mark[0]
                    : line.trimStart().startsWith(fence)
                      ? undefined
                      : fence;
        } else if (fence === undefined) {
            const level = /^ {0,3}(#{1,6})[ \t]+\S/.exec(line)?.[1]?.length;

            if (level) {
                levels.push(level);
            }
        }
    }

    const nested = levels.length === headings.length;
    const rawTitle = /^ {0,3}#[ \t]+(.+?)(?:[ \t]+#+)?[ \t]*$/m.exec(markdown)?.[1];
    const title = rawTitle === undefined ? undefined : passageText(rawTitle);
    const stack: { level: number; text: string }[] = [];
    const paths = new Map<string, string[]>();

    headings.forEach(({ id, content }, index) => {
        const level = nested ? levels[index]! : 2;

        while (stack.length > 0 && stack.at(-1)!.level >= level) {
            stack.pop();
        }

        stack.push({ level, text: content });
        paths.set(
            id,
            nested || content !== title
                ? stack.filter((entry) => entry.level > 1).map((entry) => entry.text)
                : [],
        );
    });

    return paths;
};

/** The route refuses a longer query, and the box sends no more. */
export const MAX_QUERY = 200;

/** The cut never leaves half an emoji, which Postgres jsonb refuses in the search's event. */
export const searchQuery = (text: string): string =>
    text
        .trim()
        .slice(0, MAX_QUERY)
        .replace(/[\uD800-\uDBFF]$/, '');

export const resultsOfQuery = <TRow>(
    text: string,
    answered: { query: string; rows: TRow[] } | undefined,
): TRow[] => (answered && answered.query === searchQuery(text) ? answered.rows : []);
