/**
 * The text a docs search record holds. Fumadocs' structured data slices each
 * passage from the page's Markdown source, so a passage keeps the corpus
 * contract's block syntax (a `> [!NOTE]` alert line, the `> ` of each quoted
 * line, `:::tabs` and `::tab{label="…"}` lines) and inline Markdown. These
 * functions turn a passage into the prose a reader sees.
 */

const ALERT_MARKER = /^\[!(?:NOTE|TIP|IMPORTANT|WARNING|CAUTION)\][ \t]*/i;
const TABS_LINE = /^(?::::tabs|::tab\{[^}]*\}|:::)\s*$/;
const QUOTE = /^(?:>[ \t]?)+/;

/** One Markdown table row as cells, without the outer pipes. */
const cells = (line: string): string[] =>
    line
        .trim()
        .replace(/^\||\|$/g, '')
        .split('|')
        .map((cell) => cell.trim());

/**
 * A table-row record (a header row, its separator, then one row, as
 * Fumadocs' `tableRowToStructuredData` writes it) as `Header: cell` pairs.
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

/** Inline Markdown emphasis and code marks removed, text kept. */
const inlineText = (text: string): string =>
    text
        .replace(/(\*\*|__)(.+?)\1/g, '$2')
        .replace(/(?<![\w*])[*_](?!\s)(.+?)(?<!\s)[*_](?![\w*])/g, '$1')
        .replace(/`([^`]+)`/g, '$1');

/**
 * A passage as prose: quote marks, alert markers and tab lines gone, inline
 * marks removed, lines joined by spaces, in Unicode normal form C. `table` is set on a table-row
 * record, whose cells come out as `Header: cell` pairs.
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

/** The length excerptOf aims for, in characters. */
export const EXCERPT_LENGTH = 160;

const WORD = '[\\p{L}\\p{M}\\p{N}]';

/** The words of `query` that a result can mark: two letters or more, lower case, once each, in normal form C. */
export const queryTerms = (query: string): string[] => [
    ...new Set(
        query
            .normalize('NFC')
            .toLowerCase()
            .split(/[^\p{L}\p{M}\p{N}]+/u)
            .filter((word) => [...word].length >= 2),
    ),
];

/** The number of `terms` (as queryTerms gives them) that start a word of `text`, as matchRanges matches them. */
export const termsIn = (text: string, terms: readonly string[]): number => {
    const words = text
        .normalize('NFC')
        .toLowerCase()
        .split(/[^\p{L}\p{M}\p{N}]+/u);

    return terms.filter((term) => words.some((word) => word.startsWith(term))).length;
};

/**
 * Where `query`'s words start a word of `text`, as `[start, end)` offsets
 * covering each whole word (`pin` marks `pinned`), case-insensitive and
 * Unicode-aware. The offsets belong to `text` in normal form C, which
 * passageText and excerptOf return, so a caller passes text in that form.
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

/**
 * `index` moved back to the start of its word, or left in place when no
 * space lies within `window` characters before it.
 */
const wordStart = (text: string, index: number, window: number): number => {
    if (index <= 0) {
        return 0;
    }

    const start = text.lastIndexOf(' ', index - 1) + 1;

    return index - start > window ? index : start;
};

/** `index` moved off the middle of a surrogate pair. */
const whole = (text: string, index: number): number => {
    const code = text.charCodeAt(index);

    return code >= 0xdc00 && code <= 0xdfff ? index - 1 : index;
};

/**
 * About `max` characters of `text` around the first word `query` matches,
 * cut at word boundaries with an ellipsis where text is dropped, and cut
 * at the character offset where no space lies in reach. A text that fits,
 * or has no match past the opening, keeps its opening. The result is in
 * normal form C.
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
 * The heading path of each heading id on a page: its ancestors and itself,
 * without the level-1 title the page already shows. `markdown` is the page
 * body and `headings` its headings in order (the search record's, whose
 * order the rendered page shares). A body whose ATX heading lines do not
 * match `headings` one to one gives each heading a path of its own text, and
 * the page's level-1 title an empty path.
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

/** The longest query the docs search takes: the route refuses a longer one
 *  (handler.ts), and the box sends no more than this. */
export const MAX_QUERY = 200;

/** The query the docs search box sends for its text. The cut never leaves half
 *  an emoji, which Postgres jsonb refuses in the search's event. */
export const searchQuery = (text: string): string =>
    text
        .trim()
        .slice(0, MAX_QUERY)
        .replace(/[\uD800-\uDBFF]$/, '');

/** The results of `answered` when they belong to the query in the box, else none. */
export const resultsOfQuery = <TRow>(
    text: string,
    answered: { query: string; rows: TRow[] } | undefined,
): TRow[] => (answered && answered.query === searchQuery(text) ? answered.rows : []);
