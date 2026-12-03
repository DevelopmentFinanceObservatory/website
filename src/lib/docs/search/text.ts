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
 * marks removed, lines joined by spaces. `table` is set on a table-row
 * record, whose cells come out as `Header: cell` pairs.
 */
export const passageText = (markdown: string, { table = false } = {}): string => {
    if (table) {
        return inlineText(tableRowText(markdown));
    }

    const lines = markdown
        .split('\n')
        .map((line) => line.replace(QUOTE, '').replace(ALERT_MARKER, '').trim())
        .filter((line) => line && !TABS_LINE.test(line));

    return inlineText(lines.join(' ')).replace(/\s+/g, ' ').trim();
};

/**
 * At most `max` characters of `text`, cut at a word boundary with an
 * ellipsis. When the first word of `query` (three letters or more) appears
 * past the first half of the window, the window starts a little before it.
 */
export const excerptOf = (text: string, query: string, max = 200): string => {
    if (text.length <= max) {
        return text;
    }

    const words = query
        .toLowerCase()
        .split(/\W+/)
        .filter((word) => word.length >= 3);
    const lower = text.toLowerCase();
    const at = Math.min(...words.map((word) => lower.indexOf(word)).filter((index) => index >= 0));
    let start = Number.isFinite(at) && at > max / 2 ? text.lastIndexOf(' ', at - max / 4) + 1 : 0;

    if (start + max > text.length) {
        start = text.indexOf(' ', text.length - max) + 1;
    }

    const window = text.slice(start, start + max);
    const end = start + max < text.length ? window.lastIndexOf(' ') : window.length;
    const body = window.slice(0, end > max / 2 ? end : window.length).trim();

    return `${start > 0 ? '…' : ''}${body}${start + max < text.length ? '…' : ''}`;
};
