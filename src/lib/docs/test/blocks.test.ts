/**
 * The page blocks' plain Markdown forms (the twin and the llms files), the
 * tab groups that persist a reader's choice, and the Open menu's assistant
 * links.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { docsAssistants } from '../layout/openIn.ts';
import { tabSetOf } from '../source/blocks.ts';
import { blocksAsMarkdown } from '../source/twin.ts';

test('a tab set reads as each label in bold, then its content', () => {
    const rows: [string, string][] = [
        [
            'Intro.\n\n:::tabs\n\n::tab{label="Claude"}\n\nOpen Claude.\n\n::tab{label="ChatGPT"}\n\nOpen ChatGPT.\n\n:::\n\nAfter.\n',
            'Intro.\n\n**Claude**\n\nOpen Claude.\n\n**ChatGPT**\n\nOpen ChatGPT.\n\nAfter.\n',
        ],
        // Inside a list item, the indentation stays with the content.
        [
            '1. Install.\n\n   :::tabs\n\n   ::tab{label="uv"}\n\n   Run uv.\n\n   ::tab{label="pip"}\n\n   Run pip.\n\n   :::\n',
            '1. Install.\n\n   **uv**\n\n   Run uv.\n\n   **pip**\n\n   Run pip.\n\n',
        ],
        // Unclosed: the lines stay as text, as the page shows them.
        [':::tabs\n\n::tab{label="uv"}\n\nRun uv.\n', ':::tabs\n\n::tab{label="uv"}\n\nRun uv.\n'],
    ];

    for (const [markdown, expected] of rows) {
        assert.equal(blocksAsMarkdown(markdown), expected, markdown);
    }
});

test('an address fence reads as its labelled line, and other fences stay code', () => {
    const rows: [string, string][] = [
        [
            'Add it:\n\n```text\nhttps://developmentfinance.org/mcp\n```\n\nThen ask.\n',
            'Add it:\n\nServer address: `https://developmentfinance.org/mcp`\n\nThen ask.\n',
        ],
        [
            '- Paste:\n\n  ```\n  https://developmentfinance.org/mcp\n  ```\n',
            '- Paste:\n\n  Server address: `https://developmentfinance.org/mcp`\n',
        ],
        [
            '```bash\nhttps://developmentfinance.org/mcp\n```\n',
            '```bash\nhttps://developmentfinance.org/mcp\n```\n',
        ],
        ['```text\nhttps://example.org/mcp\n```\n', '```text\nhttps://example.org/mcp\n```\n'],
    ];

    for (const [markdown, expected] of rows) {
        assert.equal(blocksAsMarkdown(markdown), expected, markdown);
    }
});

test('tab sets from one group share a persisted choice, keyed by their labels', () => {
    const rows: [string[], string | undefined, string[]?][] = [
        [['Claude', 'ChatGPT', 'Gemini', 'Le Chat (Mistral)'], 'dfo-docs-tabs:assistant'],
        [['Claude Code', 'Codex', 'Gemini CLI'], 'dfo-docs-tabs:assistant'],
        [['Claude', 'Claude Code', 'Codex', 'A zip'], 'dfo-docs-tabs:assistant'],
        [['curl', 'Python'], 'dfo-docs-tabs:language'],
        [['uv', 'pip'], 'dfo-docs-tabs:package-manager'],
        [['Python', 'pip'], undefined],
        [['Live data', 'Snapshot'], undefined],
        [['Claude API', 'Python MCP client'], undefined],
        [['Claude Code', 'Codex'], 'dfo-docs-tabs:assistant', ['claude-code', 'codex']],
        // A label that gives no value, or the value of another, falls back to
        // index values and stores no choice.
        [['Claude', ''], undefined, ['0', '1']],
        [['Claude Code', 'claude  code'], undefined, ['0', '1']],
    ];

    for (const [labels, group, values] of rows) {
        const set = tabSetOf(labels);

        assert.equal(set.groupId, group, labels.join(', '));

        if (values) {
            assert.deepEqual(set.values, values, labels.join(', '));
        }
    }
});

test('the Open menu prefills Claude and ChatGPT, and copies the prompt for Gemini', () => {
    const twin = 'https://developmentfinance.org/docs/start/use-the-website.md';
    const [claude, chatgpt, gemini] = docsAssistants(twin, 'Use the website');
    const promptOf = (href: string, key: string) => new URL(href).searchParams.get(key) ?? '';

    assert.equal(claude?.kind, 'link');
    assert.equal(
        new URL(claude!.href).origin + new URL(claude!.href).pathname,
        'https://claude.ai/new',
    );
    assert.ok(promptOf(claude!.href, 'q').includes(twin));
    // ChatGPT's `q` sends at once; `prompt` fills the composer.
    assert.equal(new URL(chatgpt!.href).origin, 'https://chatgpt.com');
    assert.ok(promptOf(chatgpt!.href, 'prompt').includes(twin));
    assert.equal(new URL(chatgpt!.href).searchParams.has('q'), false);
    assert.equal(gemini?.kind, 'copy-and-open');
    assert.equal(new URL(gemini!.href).origin, 'https://gemini.google.com');
    assert.ok(gemini?.kind === 'copy-and-open' && gemini.prompt.includes(twin));
});
