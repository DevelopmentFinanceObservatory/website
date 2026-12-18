/**
 * The docs page blocks the site draws from the corpus's own Markdown, and the
 * plain Markdown each one takes in the page's twin and the llms files:
 *
 * - an address a reader pastes into another app, such as the MCP server's,
 *   written in the corpus as a `text` fence holding only that address. The
 *   page shows it as one line with a Copy button (`DocsAddress`); the twin
 *   writes it as a labelled line.
 * - a tab set (`:::tabs` lines). The page shows tabs, and tab sets whose
 *   labels come from one group share the reader's choice across pages; the
 *   twin writes each tab as its label in bold, then its content.
 */

/** The addresses the page draws as an address block, with their labels. */
export const DOCS_ADDRESSES: Readonly<Record<string, string>> = {
    'https://developmentfinance.org/mcp': 'Server address',
};

/** The label of a fence that holds only an address, or undefined. A fence
 *  with a language other than `text` is code and stays code. */
export const addressLabelOf = (lang: string | null | undefined, value: string) =>
    !lang || lang === 'text' ? DOCS_ADDRESSES[value.trim()] : undefined;

/** An address block as plain Markdown. */
export const addressAsMarkdown = (address: string, label: string): string =>
    `${label}: \`${address}\``;

/** A tab's label line as plain Markdown. */
export const tabLabelAsMarkdown = (label: string): string => `**${label}**`;

// Tab labels by the choice they stand for. A reader who picks ChatGPT on one
// page sees ChatGPT on the next, and a pick of Python on another page leaves
// that choice alone.
const TAB_GROUPS: Readonly<Record<string, readonly string[]>> = {
    assistant: [
        'Claude',
        'ChatGPT',
        'Gemini',
        'Le Chat (Mistral)',
        'Mistral Vibe',
        'Claude Code',
        'Codex',
        'Gemini CLI',
    ],
    language: ['Python', 'TypeScript', 'curl', 'HTTP'],
    'package-manager': ['uv', 'pip'],
};

/**
 * The group a tab set's choice persists under: the one group that holds any
 * of its labels. A set whose labels span two groups, or touch none, keeps its
 * choice to itself. Labels outside every group (such as "Another agent") may
 * sit beside a group's labels; a choice one set stores that another set lacks
 * leaves the other set on its first tab.
 */
const tabGroupOf = (labels: readonly string[]): string | undefined => {
    const groups = new Set(
        labels.flatMap((label) =>
            Object.entries(TAB_GROUPS)
                .filter(([, members]) => members.includes(label))
                .map(([group]) => group),
        ),
    );

    return groups.size === 1 ? `dfo-docs-tabs:${[...groups][0]}` : undefined;
};

// Fumadocs' Tabs turns each label into its value this way (escapeValue in
// fumadocs-ui/components/tabs), so two labels that differ only in case or
// spacing name one value.
const tabValueOf = (label: string): string => label.toLowerCase().replace(/\s+/g, '-');

/**
 * A tab set's tab values and the group its choice persists under. Each tab's
 * value is its label's Fumadocs value, which a stored choice names, when
 * every label gives a distinct, non-empty one. Otherwise the values are the
 * tab indexes and the set stores no choice: an empty value throws in
 * Fumadocs' Tab, and a shared one opens two panels from one trigger.
 */
export const tabSetOf = (
    labels: readonly string[],
): { values: string[]; groupId: string | undefined } => {
    const values = labels.map(tabValueOf);

    return values.every(Boolean) && new Set(values).size === values.length
        ? { values, groupId: tabGroupOf(labels) }
        : { values: labels.map((_, index) => String(index)), groupId: undefined };
};
