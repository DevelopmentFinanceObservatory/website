import { isbot } from 'isbot';

import { clientToken } from './proxy/headers.ts';

// PowerShell sends a browser's user agent with its own token at the end, which isbot passes.
const POWERSHELL = /PowerShell\//i;

/** A request with no user agent comes from a script, so it counts as a bot. */
export const isBotAgent = (userAgent: string | null | undefined): boolean =>
    !userAgent || isbot(userAgent) || POWERSHELL.test(userAgent);

export const isBotRequest = (headers: Headers | null): boolean =>
    headers !== null && isBotAgent(headers.get('user-agent'));

export type Agent =
    'browser' | 'crawler' | 'user_fetcher' | 'sdk' | 'mcp_client' | 'other_bot' | 'none';

export type AgentVerdict = { agent: Agent; agentName: string | null };

/**
 * The first row that matches wins. The vendors publish their user agents at
 * https://platform.openai.com/docs/bots, https://support.claude.com/en/articles/8896518 and
 * https://docs.perplexity.ai/guides/bots.
 * The MCP clients are the ones seen on the production /mcp route. Antigravity is also an Electron
 * app whose pages send its name in a browser user agent, so an MCP client name counts only on /mcp.
 */
const NAMED_AGENTS: readonly (readonly [name: string, agent: Agent])[] = [
    ['GPTBot', 'crawler'],
    ['OAI-SearchBot', 'crawler'],
    ['ClaudeBot', 'crawler'],
    ['Claude-SearchBot', 'crawler'],
    ['PerplexityBot', 'crawler'],
    ['Googlebot', 'crawler'],
    ['Googlebot-Image', 'crawler'],
    ['Googlebot-News', 'crawler'],
    ['Googlebot-Video', 'crawler'],
    ['bingbot', 'crawler'],
    ['ChatGPT-User', 'user_fetcher'],
    ['Claude-User', 'user_fetcher'],
    ['Perplexity-User', 'user_fetcher'],
    ['dfo-python', 'sdk'],
    ['dfo-ts', 'sdk'],
    ['codex-mcp-client', 'mcp_client'],
    ['openai-mcp', 'mcp_client'],
    ['claude-code', 'mcp_client'],
    ['Antigravity', 'mcp_client'],
];

// A name counts as a whole token. The names have no regular-expression syntax.
const NAMED_PATTERNS = NAMED_AGENTS.map(
    ([name, agent]) =>
        [name, agent, new RegExp(`(?:^|[^\\w-])${name}(?=$|[/;\\s)])`, 'i')] as const,
);

const SDK_NAMES = new Set(
    NAMED_AGENTS.filter(([, agent]) => agent === 'sdk').map(([name]) => name),
);

const named = (userAgent: string): AgentVerdict | undefined => {
    const match = NAMED_PATTERNS.find(([, , pattern]) => pattern.test(userAgent));

    return match && { agent: match[1], agentName: match[0] };
};

/**
 * An X-DFO-Client token makes a request `sdk` whatever the user agent says. On an MCP route
 * Claude's connectors send Claude-User, so a fetcher there is an MCP client. An unnamed bot there
 * stays `other_bot`, because an MCP SDK sends its HTTP library's user agent, as a scanner does.
 */
export const requestAgent = (headers: Headers, { mcp = false } = {}): AgentVerdict => {
    const token = clientToken(headers);

    if (token) {
        const product = token.split('/', 1)[0]!.toLowerCase();

        return { agent: 'sdk', agentName: SDK_NAMES.has(product) ? product : null };
    }

    const userAgent = headers.get('user-agent')?.trim();

    if (!userAgent) {
        return { agent: 'none', agentName: null };
    }

    const match = named(userAgent);
    const verdict: AgentVerdict =
        match && (mcp || match.agent !== 'mcp_client')
            ? match
            : { agent: isBotAgent(userAgent) ? 'other_bot' : 'browser', agentName: null };

    return mcp && verdict.agent === 'user_fetcher' ? { ...verdict, agent: 'mcp_client' } : verdict;
};
