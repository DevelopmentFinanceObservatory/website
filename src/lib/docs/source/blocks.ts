/**
 * An address a reader pastes into another app is a `text` fence with only that address, and a tab
 * set is `:::tabs` lines.
 */

export const DOCS_ADDRESSES: Readonly<Record<string, string>> = {
    'https://developmentfinance.org/mcp': 'Server address',
};

export const addressLabelOf = (lang: string | null | undefined, value: string) =>
    !lang || lang === 'text' ? DOCS_ADDRESSES[value.trim()] : undefined;

export const addressAsMarkdown = (address: string, label: string): string =>
    `${label}: \`${address}\``;

export const tabLabelAsMarkdown = (label: string): string => `**${label}**`;

// A reader who picks ChatGPT on one page sees ChatGPT on the next, and a pick of Python leaves that
// choice alone.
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
 * The one group that has any of the set's labels. A set whose labels span two groups, or touch
 * none, keeps its choice to itself.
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

// Fumadocs' Tabs turns a label into its value this way (escapeValue in
// fumadocs-ui/components/tabs), so two labels that differ only in case or spacing name one value.
const tabValueOf = (label: string): string => label.toLowerCase().replace(/\s+/g, '-');

/**
 * When the labels' Fumadocs values are not distinct and non-empty, the values are the tab indexes
 * and the set stores no choice: an empty value throws in Fumadocs' Tab, and a shared one opens two
 * panels from one trigger.
 */
export const tabSetOf = (
    labels: readonly string[],
): { values: string[]; groupId: string | undefined } => {
    const values = labels.map(tabValueOf);

    return values.every(Boolean) && new Set(values).size === values.length
        ? { values, groupId: tabGroupOf(labels) }
        : { values: labels.map((_, index) => String(index)), groupId: undefined };
};
