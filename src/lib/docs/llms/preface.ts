/**
 * The words at the top of /llms.txt: what the Development Finance Observatory
 * is and is not, and which docs page answers which task. Edit this file to
 * change them; the page index below them is built from the docs corpus.
 *
 * Links are site paths and resolve against the site origin.
 */

export const LLMS_TITLE = 'Development Finance Observatory docs';

export const LLMS_SUMMARY =
    'The DFO puts development finance data (aid, debt and economic indicators) into one knowledge graph and serves it through a search, an API, an MCP server and Skills.';

export const LLMS_PREFACE = `The Development Finance Observatory (DFO) is a public service of ONE that brings figures from many sources into one knowledge graph, with the source and method of each series attached. You can search it, fetch a dataset as a table, chart or share a result, and read the documentation of each source and method.

The DFO is not a forecast, a ranking of countries or a source of its own statistics. Every figure comes from a named upstream publisher, and each dataset page says which one. Ask the DFO for data and cite the source it returns.

Which page answers which task:

- Find data and answer a question with it: [Get data](/docs/get-started/get-data.md) and [where the numbers come from](/docs/data/where-the-numbers-come-from.md).
- Call the API from code: the [API quickstart](/docs/api/quickstart.md), [conventions](/docs/api/conventions.md) and [Use data in code](/docs/build/use-data-in-code.md).
- Connect an assistant over MCP: [Connect](/docs/mcp/connect.md) and [what you can ask](/docs/mcp/what-you-can-ask.md).
- Teach an assistant a method with Skills: [what a Skill is](/docs/skills/what-a-skill-is.md) and [use Skills in your agent](/docs/skills/use-in-your-agent.md).
- Share a result or embed a chart: [Share](/docs/build/share.md) and [Embed](/docs/build/embed.md).

Every page has a Markdown twin at its URL plus \`.md\`. \`/llms-full.txt\` joins all twins, and \`/docs/<section>/llms-full.txt\` joins those of one section.`;
