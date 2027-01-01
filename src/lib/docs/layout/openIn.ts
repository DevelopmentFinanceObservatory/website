/**
 * OpenAI documents neither of ChatGPT's parameters: `prompt` prefills the composer, and `q` sends
 * the message at once. Gemini takes no prompt in its URL, so the menu copies the prompt and opens a
 * new chat.
 */

export type DocsAssistant =
    | { name: 'Claude' | 'ChatGPT'; kind: 'link'; href: string }
    | { name: 'Gemini'; kind: 'copy-and-open'; href: string; prompt: string };

export const docsPrompt = (twinUrl: string, title: string): string =>
    `Read ${twinUrl}, the Markdown of the DFO docs page "${title}". I want to ask questions about it.`;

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
