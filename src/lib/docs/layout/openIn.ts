/**
 * The assistants a docs page's Open menu hands the page to, each with a
 * prompt that names the page's Markdown twin.
 *
 * - Claude prefills a new chat from `q` (claude.ai/new?q=, the form Anthropic
 *   documents for its desktop and mobile links), and the reader sends it.
 * - ChatGPT prefills its composer from `prompt`; its `q` sends the message at
 *   once. OpenAI's help centre documents neither.
 * - Gemini takes no prompt in its URL, so the menu copies the prompt and opens
 *   a new Gemini chat for the reader to paste it into.
 */

export type DocsAssistant =
    | { name: 'Claude' | 'ChatGPT'; kind: 'link'; href: string }
    | { name: 'Gemini'; kind: 'copy-and-open'; href: string; prompt: string };

/** The prompt that asks an assistant to read a page. */
export const docsPrompt = (twinUrl: string, title: string): string =>
    `Read ${twinUrl}, the Markdown of the DFO docs page "${title}". I want to ask questions about it.`;

/** The Open menu's assistants for the page whose twin is at `twinUrl`. */
export const docsAssistants = (twinUrl: string, title: string): DocsAssistant[] => {
    const prompt = docsPrompt(twinUrl, title);

    return [
        {
            name: 'Claude',
            kind: 'link',
            href: `https://claude.ai/new?${new URLSearchParams({ q: prompt })}`,
        },
        {
            name: 'ChatGPT',
            kind: 'link',
            href: `https://chatgpt.com/?${new URLSearchParams({ prompt })}`,
        },
        { name: 'Gemini', kind: 'copy-and-open', href: 'https://gemini.google.com/app', prompt },
    ];
};
